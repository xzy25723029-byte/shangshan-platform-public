<script setup>
import { computed, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import MilestoneTimeline from "./MilestoneTimeline.vue";

const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(["changed"]);
const call = innovationApi(useAuthStore().user);
const midterm = computed(() => props.project.stages.find((stage) => stage.kind === "midterm"));
const milestoneStatuses = { planned: "待开始", in_progress: "进行中", completed: "已完成" };
const midtermStatuses = { ...milestoneStatuses, planned: "待提交", draft: "草稿 · 待确认", awaiting_review: "待审核", needs_revision: "请再想想" };
const completionRules = { on_submission: "材料交齐即完成", on_approval: "材料交齐且审核通过" };
const timeline = computed(() => props.project.stages.filter((stage) => stage.published_at).map((stage) => ({
  id: stage.id, name: stage.name, date: stage.due_date || "待定",
  state: stage.status === "completed" ? "done" : stage.status === "planned" ? "" : "current",
})));
const editing = ref("");
const form = ref(null);
const mentors = ref([]);
const loadingMentors = ref(false);
const mentorsError = ref("");
const saving = ref(false);
const actionError = ref("");
async function loadMentors() {
  loadingMentors.value = true;
  mentorsError.value = "";
  try {
    const directory = await call("directory");
    mentors.value = directory.people.filter((user) => user.role === "mentor");
  } catch (error) {
    mentorsError.value = error.message;
  } finally {
    loadingMentors.value = false;
  }
}

function edit(kind, stage) {
  actionError.value = "";
  editing.value = kind;
  form.value = {
    id: stage?.id || window.crypto.randomUUID(),
    revision: stage?.revision,
    name: stage?.name || "",
    due_date: stage?.due_date || "",
    status: stage?.milestone_status || "planned",
    materials: stage?.materials?.join("\n") || "",
    reviewer_id: stage?.reviewer_id || "",
    completion_rule: stage?.completion_rule || "",
    criteria: stage?.criteria || "",
  };
  if (kind === "midterm") void loadMentors();
}

async function save(operation, payload) {
  if (saving.value) return false;
  actionError.value = "";
  saving.value = true;
  try {
    await call(operation, { project_id: props.project.id, ...payload });
    emit("changed");
    return true;
  } catch (error) {
    actionError.value = error.message;
    return false;
  } finally {
    saving.value = false;
  }
}

async function saveStage(event) {
  const kind = editing.value;
  const values = { ...form.value };
  if (kind === "midterm") {
    values.materials = values.materials.split("\n").map((name) => name.trim()).filter(Boolean);
    values.publish = event.submitter?.value === "publish";
  }
  if (await save(kind === "midterm" ? "save_midterm" : "save_milestone", values)) editing.value = "";
}

</script>

<template>
  <section aria-label="课题里程碑" class="card innovation-card">
    <header class="innovation-toolbar">
      <h2>课题里程碑</h2>
      <button v-if="project.can_manage && !editing" type="button" class="btn ghost" @click="edit('milestone')">添加里程碑</button>
    </header>
    <MilestoneTimeline v-if="timeline.length" :items="timeline" />
    <p v-else>还没有已发布的阶段。</p>
    <ul v-if="project.stages.some((stage) => stage.kind === 'milestone')" class="innovation-list">
      <li v-for="stage in project.stages.filter((item) => item.kind === 'milestone')" :key="stage.id">
        <span><b>{{ stage.name }}</b> · {{ milestoneStatuses[stage.status] }}<template v-if="stage.due_date"> · 截止 {{ stage.due_date }}</template></span>
        <button v-if="project.can_manage && !editing" type="button" class="text-link" :aria-label="`编辑里程碑：${stage.name}`" @click="edit('milestone', stage)">编辑</button>
      </li>
    </ul>
    <form v-if="editing === 'milestone'" class="innovation-form" aria-label="编辑里程碑" @submit.prevent="saveStage">
      <fieldset :disabled="saving">
        <div class="innovation-fields">
          <label>阶段名称 <input v-model.trim="form.name" required maxlength="120" /></label>
          <label>阶段截止日期 <input v-model="form.due_date" type="date" required /></label>
          <label>阶段状态
            <select v-model="form.status">
              <option v-for="(label, status) in milestoneStatuses" :key="status" :value="status">{{ label }}</option>
            </select>
          </label>
        </div>
        <div class="innovation-actions">
          <button type="submit" class="btn">保存里程碑</button>
          <button type="button" class="btn ghost" @click="editing = ''">取消</button>
        </div>
      </fieldset>
    </form>
  </section>

  <section aria-label="中期检查" class="card innovation-card">
    <header class="innovation-toolbar">
      <h2>中期检查</h2>
      <span v-if="midterm" class="pill">{{ midtermStatuses[midterm.status] }}</span>
    </header>
    <p v-if="!midterm">中期检查要求待导师确认。</p>
    <template v-else>
      <dl class="innovation-facts">
        <div><dt>截止日期</dt><dd>{{ midterm.due_date || "待确认" }}<span v-if="midterm.overdue"> · 已过截止日</span></dd></div>
        <div><dt>审核人</dt><dd>{{ midterm.reviewer_name || "待确认" }}</dd></div>
        <div><dt>完成方式</dt><dd>{{ completionRules[midterm.completion_rule] || "待确认" }}</dd></div>
      </dl>
      <h3>需提交的材料</h3>
      <ul v-if="midterm.materials.length">
        <li v-for="name in midterm.materials" :key="name">{{ name }}</li>
      </ul>
      <p v-else>待确认</p>
      <h3>完成标准</h3>
      <p class="innovation-text">{{ midterm.criteria || "待确认" }}</p>
    </template>
    <button v-if="project.can_manage && !editing && !midterm?.has_requirements_submission" type="button" class="btn ghost" @click="edit('midterm', midterm)">
      {{ midterm ? "编辑中期要求" : "配置中期要求" }}
    </button>
    <form v-if="editing === 'midterm'" class="innovation-form" aria-label="配置中期要求" @submit.prevent="saveStage">
      <p v-if="mentorsError" role="alert">{{ mentorsError }} <button type="button" class="text-link" @click="loadMentors">重试</button></p>
      <fieldset :disabled="saving || loadingMentors || !!mentorsError">
        <div class="innovation-fields">
          <label>中期截止日期 <input v-model="form.due_date" type="date" /></label>
          <label>审核导师
            <select v-model="form.reviewer_id">
              <option value="">待确认</option>
              <option v-for="mentor in mentors" :key="mentor.id" :value="mentor.id">{{ mentor.name }}</option>
            </select>
          </label>
          <label>完成规则
            <select v-model="form.completion_rule">
              <option value="">待确认</option>
              <option v-for="(label, rule) in completionRules" :key="rule" :value="rule">{{ label }}</option>
            </select>
          </label>
        </div>
        <label>材料清单 <textarea v-model="form.materials" rows="4" placeholder="每行一项材料" /></label>
        <label>完成标准 <textarea v-model.trim="form.criteria" maxlength="3000" rows="3" /></label>
        <div class="innovation-actions">
          <button v-if="!midterm?.published_at" type="submit" value="draft" class="btn ghost">保存草稿</button>
          <button type="submit" value="publish" class="btn">确认并发布</button>
          <button type="button" class="text-link" @click="editing = ''">取消</button>
        </div>
      </fieldset>
    </form>

    <p v-if="actionError" role="alert">{{ actionError }}</p>
  </section>
</template>
