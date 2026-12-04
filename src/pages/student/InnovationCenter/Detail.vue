<script setup>
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { innovationApi } from "../../../api/innovation";
import { useAuthStore } from "../../../stores/auth";
import ProjectSetupForm from "../../../components/project/ProjectSetupForm.vue";
import ProjectStages from "../../../components/project/ProjectStages.vue";
import ProjectBoard from "../../../components/project/ProjectBoard.vue";
import Progress from "./Progress.vue";
import "../../../styles/innovation.css";

const route = useRoute();
const auth = useAuthStore();
const call = innovationApi(auth.user);
const back = computed(() => auth.isMentor ? "/mentor/projects" : auth.canManageContent ? "/admin/projects" : "/student/project");
const project = ref(null);
const loading = ref(true);
const loadError = ref("");
const assigning = ref(false);
let requestNumber = 0;

async function loadProject() {
  const id = route.params.id;
  const request = ++requestNumber;
  loading.value = true;
  loadError.value = "";
  try {
    const result = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) ? await call("detail", { project_id: id }) : null;
    if (request === requestNumber) project.value = result;
  } catch (error) {
    if (request === requestNumber) loadError.value = error.message;
  } finally {
    if (request === requestNumber) loading.value = false;
  }
}

async function assigned() {
  assigning.value = false;
  await loadProject();
}

watch(() => route.params.id, () => {
  project.value = null;
  assigning.value = false;
  void loadProject();
}, { immediate: true });
</script>

<template>
  <router-link :to="back" class="text-link">返回课题列表</router-link>
  <p v-if="loadError" role="alert">{{ loadError }} <button type="button" class="text-link" @click="loadProject">重试</button></p>
  <p v-if="loading && !project" role="status">正在读取课题…</p>
  <p v-else-if="!project && !loadError">无法访问此课题，或课题已不存在。</p>

  <div v-if="project" :key="project.id">
    <div class="page-banner innovation-project-banner">
      <div>
        <span class="pill">{{ project.status === "archived" ? "已归档" : "进行中" }}</span>
        <h1>{{ project.name }}</h1>
        <p>{{ [project.type, project.field, project.started_at].filter(Boolean).join(" · ") }}</p>
      </div>
    </div>
    <div class="innovation-layout">
      <section class="card innovation-card">
        <h2>课题摘要</h2>
        <p class="innovation-text">{{ project.abstract || "暂未填写摘要。" }}</p>
      </section>
      <section class="card innovation-card" aria-label="课题成员">
        <header class="innovation-toolbar">
          <h2>课题成员</h2>
          <button v-if="project.can_manage && !assigning" type="button" class="btn ghost" @click="assigning = true">分配成员</button>
        </header>
        <dl class="innovation-facts">
          <div><dt>学生负责人</dt><dd>{{ project.owner_name }}</dd></div>
          <div><dt>指导导师</dt><dd>{{ project.mentor_name || "待分配" }}</dd></div>
        </dl>
        <ul v-if="project.members.some((member) => member.id !== project.owner_id)" class="innovation-list">
          <li v-for="member in project.members.filter((item) => item.id !== project.owner_id)" :key="member.id">
            <b>{{ member.name }}</b><span>{{ member.duty || member.role || "成员" }}</span>
          </li>
        </ul>
      </section>
    </div>
    <section v-if="assigning" class="card innovation-card">
      <h2>分配课题成员</h2>
      <ProjectSetupForm :project="project" @saved="assigned" @cancel="assigning = false" />
    </section>
    <ProjectStages :project="project" @changed="loadProject" />
    <ProjectBoard :project="project" @changed="loadProject" />
    <Progress v-if="project.can_submit" :project-id="project.id" />
  </div>
</template>

<style scoped>
.innovation-project-banner { margin-top: 10px; }
.innovation-project-banner .pill { display: inline-block; margin-bottom: 6px; }
.innovation-project-banner p:empty { display: none; }
</style>
