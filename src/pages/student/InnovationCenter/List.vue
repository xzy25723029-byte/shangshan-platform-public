<script setup>
import { computed, ref, onMounted } from "vue";
import { useRouter } from "vue-router";
import { innovationApi } from "../../../api/innovation";
import { useAuthStore } from "../../../stores/auth";
import ProjectSetupForm from "../../../components/project/ProjectSetupForm.vue";
import { ArrowRight } from "@/icons";
import "../../../styles/innovation.css";

const props = defineProps({ embedded: Boolean });
const auth = useAuthStore();
const router = useRouter();
const call = innovationApi(auth.user);
const canCreate = computed(() => auth.isMentor || auth.canManageContent);
const base = computed(() => auth.isMentor ? "/mentor/projects" : auth.canManageContent ? "/admin/projects" : "/student/project");
const projects = ref([]);
const loading = ref(true);
const loadError = ref("");
const query = ref("");
const creating = ref(false);

async function loadProjects() {
  loading.value = true;
  loadError.value = "";
  try {
    projects.value = await call("list", { query: query.value });
  } catch (error) {
    loadError.value = error.message;
  } finally {
    loading.value = false;
  }
}

async function created(id) {
  creating.value = false;
  await router.push(`${base.value}/${id}`);
}

onMounted(loadProjects);
</script>

<template>
  <div class="pc-list">
    <div v-if="!props.embedded" class="page-banner">
      <div>
        <h1>{{ canCreate ? "大创管理" : "大创中心" }}</h1>
        <p>{{ canCreate ? "管理课题成员、阶段要求与任务" : "查看参与的课题、里程碑与任务" }}</p>
      </div>
    </div>

    <div v-if="!canCreate" class="card pc-prereq">
      <b>立项前建议先完成：</b>
      <span>至少一次产业调研记录</span>
      <span>至少一条原话墙来源</span>
      <span>能量流物质流六问初步回答</span>
    </div>

    <div class="innovation-toolbar">
      <form class="innovation-search" aria-label="查询课题" @submit.prevent="loadProjects">
        <input v-model="query" type="search" placeholder="搜索课题名称、类型或领域" aria-label="课题关键词" />
        <button type="submit" class="btn ghost" :disabled="loading">查询</button>
      </form>
      <button v-if="canCreate && !creating" type="button" class="btn" @click="creating = true">新建课题</button>
    </div>
    <section v-if="creating" class="card innovation-card">
      <h2>新建课题</h2>
      <ProjectSetupForm @saved="created" @cancel="creating = false" />
    </section>
    <p v-if="loading" role="status">正在读取课题…</p>
    <div v-else-if="loadError" role="alert">
      <p>{{ loadError }}</p>
      <button type="button" class="btn ghost" @click="loadProjects">重试</button>
    </div>
    <p v-else-if="!projects.length">{{ query ? "没有匹配的课题。" : "目前没有可查看的大创课题。" }}</p>
    <div v-else class="pc-grid">
      <article v-for="p in projects" :key="p.id" class="card pc-card">
        <header>
          <span v-if="p.type" class="pill">{{ p.type }}</span>
          <em>{{ p.status === "archived" ? "已归档" : "进行中" }}</em>
        </header>
        <h2>{{ p.name }}</h2>
        <p>{{ p.abstract }}</p>
        <dl>
          <div><dt>负责人</dt><dd>{{ p.owner_name }}</dd></div>
          <div><dt>指导导师</dt><dd>{{ p.mentor_name || "待分配" }}</dd></div>
          <div v-if="p.started_at"><dt>立项日期</dt><dd>{{ p.started_at }}</dd></div>
          <div v-if="p.field"><dt>所属领域</dt><dd>{{ p.field }}</dd></div>
        </dl>
        <router-link class="btn" :to="`${base}/${p.id}`">进入课题 <ArrowRight :size="14" /></router-link>
      </article>
    </div>
  </div>
</template>

<style scoped>
.pc-prereq {
  padding: 14px 20px;
  margin-bottom: 14px;
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.pc-prereq b { font-size: 13px; color: #0d5e68; }
.pc-prereq span {
  font-size: 11px;
  color: #14727d;
  background: #eef8f9;
  border: 1px solid #d3e9ec;
  border-radius: 999px;
  padding: 5px 12px;
}
.pc-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; }
.pc-card { padding: 20px 24px; display: flex; flex-direction: column; gap: 10px; }
.pc-card header { display: flex; justify-content: space-between; align-items: center; }
.pc-card em { font-style: normal; font-size: 11px; color: #168678; background: #e7f6f2; border-radius: 12px; padding: 4px 9px; }
.pc-card h2 { margin: 0; font-size: 18px; color: var(--ink); }
.pc-card p { margin: 0; font-size: 12px; line-height: 1.8; color: #5e747e; flex: 1; }
.pc-card dl { margin: 0; display: flex; gap: 22px; }
.pc-card dt { font-size: 10px; color: #8a9ba2; }
.pc-card dd { margin: 3px 0 0; font-size: 12px; font-weight: 700; color: #3d5560; }
.pc-card .btn { align-self: flex-start; text-decoration: none; }
@media (max-width: 700px) { .pc-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
