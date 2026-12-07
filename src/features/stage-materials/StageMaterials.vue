<script setup>
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useAuthStore } from "../../stores/auth";
import { useMock } from "../../api";
import { stages, statusNames, getStageMaterials, uploadStageFile, submitStageMaterials, downloadStageFile, reviewStageSubmission } from "./api";

const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(["changed"]);
const user = useAuthStore().user;
const route = useRoute();
const requestedStage = route.params.stage || route.query.stage;
const stage = ref(Object.hasOwn(stages, requestedStage) ? requestedStage : "midterm");
const requirements = computed(() => stage.value === "midterm"
  ? props.project.stages.find(s => s.kind === "midterm" && s.published_at) : null);
const reviewer = computed(() => user.role === "mentor" && user.id === (requirements.value?.reviewer_id || props.project.mentor_id));
const selectedFiles = ref(Object.create(null));
const feedback = ref("");
const drafts = ref([]);
const history = ref([]);
const chosen = ref([]);
const queue = ref([]);
const loading = ref(false);
const busy = ref("");
const error = ref("");
const notice = ref("");
const selectedVersion = ref(route.query.submission || "");
const ready = computed(() => chosen.value.length && (!requirements.value ||
  requirements.value.materials.every(label => chosen.value.includes(selectedFiles.value[label]))));
const locked = computed(() => !!busy.value || loading.value);
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
let requestId;
let loadNumber = 0;

async function refresh() {
  const number = ++loadNumber;
  loading.value = true;
  error.value = "";
  try {
    const result = await getStageMaterials(props.project.id, stage.value, user);
    if (number !== loadNumber) return;
    drafts.value = result.drafts;
    history.value = result.history;
    chosen.value = chosen.value.filter(id => result.drafts.some(f => f.id === id));
  } catch {
    if (number === loadNumber) error.value = "读取材料失败，请刷新重试。";
  } finally {
    if (number === loadNumber) loading.value = false;
  }
}
watch(stage, () => {
  drafts.value = history.value = chosen.value = [];
  selectedFiles.value = Object.create(null);
  feedback.value = "";
  requestId = undefined;
  notice.value = "";
  refresh();
}, { immediate: true });
function refreshProjectAndFiles() {
  emit("changed");
  void refresh();
}
watch(() => requirements.value?.revision, () => { selectedFiles.value = Object.create(null); });
watch([chosen, selectedFiles], () => { requestId = undefined; }, { flush: "sync", deep: true });

function pick(event) {
  for (const file of event.target.files) {
    queue.value.push({ id: window.crypto.randomUUID(), file, percent: 0 });
  }
  event.target.value = "";
  notice.value = error.value = "";
}
async function upload() {
  if (locked.value || !queue.value.length) return;
  busy.value = "upload";
  notice.value = error.value = "";
  const uploaded = [];
  let failure = "";
  try {
    while (queue.value.length) {
      const item = queue.value[0];
      await uploadStageFile(props.project.id, stage.value, item, user, n => { item.percent = n; });
      uploaded.push(item.id);
      queue.value.shift();
    }
  } catch (e) {
    failure = e.message || "上传失败，请重试。";
  } finally {
    chosen.value = [...new Set([...chosen.value, ...uploaded])];
    await refresh();
    if (failure) error.value = failure;
    else if (uploaded.length) notice.value = "文件已上传，可选择材料后正式提交。";
    busy.value = "";
  }
}
async function submit() {
  if (locked.value || !ready.value || queue.value.length) return;
  busy.value = "submit";
  error.value = notice.value = "";
  try {
    requestId ||= window.crypto.randomUUID();
    const requirement = requirements.value && {
      revision: requirements.value.revision,
      files: Object.fromEntries(requirements.value.materials.map(label => [label, selectedFiles.value[label]])),
    };
    const result = await submitStageMaterials(props.project.id, stage.value, requestId, [...chosen.value], user, requirement);
    selectedVersion.value = result.id;
    selectedFiles.value = Object.create(null);
    chosen.value = [];
    notice.value = "第 " + result.version + " 版已提交，状态为待审。";
    await refresh();
    emit("changed");
  } catch (e) {
    error.value = e.message || "未能确认提交结果，请重试或刷新历史版本。";
  } finally {
    busy.value = "";
  }
}
async function review(entry, decision) {
  if (locked.value) return;
  busy.value = "review";
  error.value = notice.value = "";
  try {
    await reviewStageSubmission(entry, decision, feedback.value, user);
    feedback.value = "";
    notice.value = "第 " + entry.version + " 版" + statusNames[decision] + "。";
    await refresh();
    emit("changed");
  } catch (e) {
    error.value = e.message || "审核失败，请刷新后重试。";
  } finally {
    busy.value = "";
  }
}
async function download(file) {
  try { await downloadStageFile(file, user); }
  catch { error.value = "下载失败，请重新获取下载地址。"; }
}
</script>

<template>
  <section class="card materials" aria-label="阶段材料">
    <header>
      <h2>阶段材料</h2>
      <label>项目阶段
        <select v-model="stage" :disabled="locked || !!queue.length">
          <option v-for="(label, key) in stages" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
    </header>
    <p v-if="useMock">演示模式 · 文件仅保存在当前浏览器</p>
    <div v-if="requirements" class="stage-requirements">
      <h3>本阶段提交要求</h3>
      <p>截止 {{ requirements.due_date }} · 审核导师 {{ requirements.reviewer_name }}</p>
      <p>{{ requirements.criteria }}</p>
      <ul><li v-for="label in requirements.materials" :key="label">{{ label }}</li></ul>
    </div>
    <template v-if="project.can_submit">
      <label>选择文件 <input type="file" multiple :disabled="locked" @change="pick" /></label>
      <ul v-if="queue.length">
        <li v-for="item in queue" :key="item.id">
          {{ item.file.name }}
          <template v-if="busy === 'upload' && item === queue[0]">
            <progress :value="item.percent" max="100" aria-label="上传进度" /> {{ item.percent }}%
          </template>
          <button v-else type="button" class="text-link" :disabled="locked" @click="queue = queue.filter(f => f.id !== item.id)">移除</button>
        </li>
      </ul>
      <button type="button" class="btn ghost" :disabled="locked || !queue.length" @click="upload">
        {{ busy === "upload" ? "正在上传…" : "上传文件" }}
      </button>
      <div class="history-heading">
        <h3>已上传材料</h3>
        <button type="button" class="text-link" :disabled="locked" @click="refreshProjectAndFiles">刷新材料和版本</button>
      </div>
      <p v-if="!drafts.length && !loading && !error">本阶段暂无待提交材料。</p>
      <label v-for="file in drafts" :key="file.id" class="choice">
        <input v-model="chosen" type="checkbox" :value="file.id" :disabled="locked" /> {{ file.file_name }}
      </label>
      <label v-for="label in requirements?.materials || []" :key="label">
        {{ label }}对应附件
        <select v-model="selectedFiles[label]" :disabled="locked">
          <option disabled value="">选择已勾选的材料</option>
          <option v-for="file in drafts.filter(f => chosen.includes(f.id))" :key="file.id" :value="file.id">{{ file.file_name }}</option>
        </select>
      </label>
      <button type="button" class="btn" :disabled="locked || !ready || !!queue.length" @click="submit">
        {{ busy === "submit" ? "正在提交…" : "代表小组正式提交" }}
      </button>
    </template>
    <button v-else type="button" class="text-link" :disabled="locked" @click="refreshProjectAndFiles">刷新版本</button>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <h3>历史版本</h3>
    <p v-if="!history.length && !loading && !error">本阶段暂无正式提交。</p>
    <details v-for="entry in history" :key="entry.id" :open="entry.id === selectedVersion">
      <summary>第 {{ entry.version }} 版 · {{ statusNames[entry.status] }} · {{ entry.submitter_name }} ·
        <time :datetime="entry.submitted_at">{{ dateFormat.format(new Date(entry.submitted_at)) }}</time>
      </summary>
      <template v-if="entry.requirement_snapshot">
        <p>提交时的完成标准：{{ entry.requirement_snapshot.criteria }}</p>
        <ul>
          <li v-for="label in entry.requirement_snapshot.materials" :key="label">
            {{ label }} · {{ entry.files.find(f => f.id === entry.requirement_files?.[label])?.file_name }}
          </li>
        </ul>
      </template>
      <p v-if="entry.review_feedback">审核反馈：{{ entry.review_feedback }}</p>
      <form v-if="reviewer && entry.id === history[0]?.id && entry.status === 'pending'" aria-label="审核阶段材料" @submit.prevent>
        <label>审核反馈 <textarea v-model.trim="feedback" maxlength="3000" rows="2" /></label>
        <button type="button" class="btn" :disabled="locked" @click="review(entry, 'approved')">通过</button>
        <button type="button" class="btn ghost" :disabled="locked || !feedback" @click="review(entry, 'returned')">退回补充</button>
      </form>
      <ul>
        <li v-for="file in entry.files" :key="file.id">
          <button type="button" class="text-link" @click="download(file)">下载 {{ file.file_name }}</button>
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.materials { padding: 18px; margin-bottom: 12px; overflow-wrap: anywhere; }
.materials header, .history-heading { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
.materials h2 { margin: 0; font-size: 18px; }
.materials h3 { margin: 16px 0 8px; font-size: 15px; }
.materials label, .materials details { display: block; margin: 8px 0; }
.materials select { font: inherit; margin-left: 4px; }
.materials input[type=file] { max-width: 100%; }
.materials summary { cursor: pointer; }
.materials ul { padding-inline-start: 20px; }
.materials progress { max-width: 35%; }
.materials p { color: var(--muted); }
.materials [role=alert] { color: var(--ink); }
</style>
