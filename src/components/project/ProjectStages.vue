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
const feedback = ref("");
const evidence = ref({});
const submitting = ref(false);
const evaluating = ref(false);
const evaluation = ref(null);
const evaluationError = ref("");
const currentEvaluation = computed(() => evaluation.value?.revision === midterm.value?.revision &&
  evaluation.value?.submitted_at === midterm.value?.submission?.submitted_at ? evaluation.value : null);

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
    materials: stage?.materials.join("\n") || "",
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

function startSubmission() {
  actionError.value = "";
  evidence.value = Object.fromEntries(midterm.value.materials.map((name) => [name, midterm.value.submission?.materials[name] || ""]));
  submitting.value = true;
}

async function submitMaterials() {
  if (await save("submit_stage", {
    stage_id: midterm.value.id, revision: midterm.value.revision, materials: evidence.value,
  })) submitting.value = false;
}

async function review(event) {
  if (await save("review_stage", {
    stage_id: midterm.value.id, revision: midterm.value.revision, status: event.submitter?.value,
    submitted_at: midterm.value.submission.submitted_at, feedback: feedback.value,
  })) feedback.value = "";
}

async function evaluate() {
  if (evaluating.value) return;
  evaluation.value = null;
  evaluationError.value = "";
  evaluating.value = true;
  try {
    evaluation.value = await call("evaluate", {
      project_id: props.project.id, stage_id: midterm.value.id, revision: midterm.value.revision,
    });
  } catch (error) {
    evaluationError.value = error.message;
  } finally {
    evaluating.value = false;
  }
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
    <button v-if="project.can_manage && !editing && !midterm?.submission" type="button" class="btn ghost" @click="edit('midterm', midterm)">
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

    <template v-if="midterm?.submission">
      <details class="innovation-submission">
        <summary>已提交材料</summary>
        <dl v-for="name in midterm.materials" :key="name">
          <dt>{{ name }}</dt><dd class="innovation-text">{{ midterm.submission.materials[name] }}</dd>
        </dl>
      </details>
      <p v-if="midterm.submission.feedback" class="innovation-text">审核反馈 {{ midterm.submission.feedback }}</p>
    </template>
    <button v-if="project.can_submit && midterm?.published_at && (!midterm.submission || midterm.status === 'needs_revision') && !submitting"
      type="button" class="btn" @click="startSubmission">{{ midterm.submission ? "补充并重新提交" : "填写中期材料" }}</button>
    <form v-if="submitting" class="innovation-form" aria-label="提交中期材料" @submit.prevent="submitMaterials">
      <fieldset :disabled="saving">
        <label v-for="name in midterm.materials" :key="name">{{ name }}
          <textarea v-model.trim="evidence[name]" required maxlength="4000" rows="3" placeholder="填写材料内容或可访问的链接" />
        </label>
        <div class="innovation-actions">
          <button type="submit" class="btn">提交材料</button>
          <button type="button" class="btn ghost" @click="submitting = false">取消</button>
        </div>
      </fieldset>
    </form>
    <div v-if="midterm?.can_review && midterm.submission" class="innovation-submission">
      <h3>导师审核</h3>
      <template v-if="!midterm.submission.verdict">
        <form class="innovation-form" aria-label="导师审核" @submit.prevent="review">
          <fieldset :disabled="saving">
            <label>审核反馈 <textarea v-model.trim="feedback" maxlength="3000" rows="3" placeholder="退回时请说明需要补充什么" /></label>
            <div class="innovation-actions">
              <button type="submit" value="approved" class="btn">通过</button>
              <button type="submit" value="needs_revision" class="btn ghost">请再想想</button>
            </div>
          </fieldset>
        </form>
      </template>
      <details>
        <summary>Grok 评估建议</summary>
        <p>发起评估会将本次材料文本和已发布的要求发送给 Grok。</p>
        <button type="button" class="btn ghost" :disabled="evaluating" @click="evaluate">{{ evaluating ? "正在评估…" : "发送并获取建议" }}</button>
        <p v-if="evaluationError" role="alert">{{ evaluationError }}</p>
        <p v-if="currentEvaluation" class="innovation-text">{{ currentEvaluation.reply }}</p>
      </details>
    </div>
    <p v-if="actionError" role="alert">{{ actionError }}</p>
  </section>
</template>
