/* ============================================================
   Supabase 实现（云服务）
   接入步骤（见 README「接入 Supabase」）：
   1. .env 填写 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
   2. Supabase SQL Editor 按序执行 supabase/migrations/*.sql
   3. 部署 Edge Function：ai-mentor / storage-signed
   4. VITE_USE_MOCK=false 即切换到此实现
   未接入的函数返回本地演示数据并告警，页面不崩
   ============================================================ */
import { createClient } from "@supabase/supabase-js";
import * as mock from "./mock";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;

/* mock 模式下模块被 import 但不调用：用占位客户端避免顶层抛错；
   接入真实后端（VITE_USE_MOCK=false + .env 配置）后使用真实 URL */
export const supabase = createClient(url || "https://placeholder.supabase.co", anonKey || "placeholder-anon-key");

const localFallback = (name, fn) => async (...args) => {
  console.warn(`[supabase] ${name} 云端接入中，本次返回本地演示数据`);
  return fn(...args);
};

const uid = async () => (await supabase.auth.getUser()).data.user?.id;

// 企业微信绑定信息仅通过当前账号的验证接口读取。
const profileColumns = "id, username, real_name, role, grade, avatar_url, status, created_at, mentor_id, can_manage_platform, is_platform_owner";
const toClientUser = (p) => ({
  id: p.id,
  username: p.username,
  email: p.username,
  name: p.real_name,
  role: p.role,
  mentorId: p.mentor_id || null,
  canManagePlatform: p.role === "mentor" && p.can_manage_platform === true,
  isPlatformOwner: p.role === "mentor" && p.can_manage_platform === true && p.is_platform_owner === true,
  grade: p.grade || "",
  avatar: p.avatar_url || "avatar-user.png",
  mode: "formal",
  status: p.status || "pending",
  createdAt: p.created_at?.slice(0, 10) || "",
});

/* ---------- auth ---------- */
export async function login() {
  throw new Error("请使用邮箱注册或登录");
}
export const loginAs = login;

async function readProfile(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

export async function logout() {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) throw error;
}

async function profileOf(userId) {
  const profile = await readProfile(supabase.from("profiles").select(profileColumns).eq("id", userId).maybeSingle());
  const waiting = profile?.status === "pending" && ["student", "mentor"].includes(profile.role);
  if (!profile || !["student", "mentor"].includes(profile.role) || (!waiting && profile.status !== "approved")) {
    await logout();
    throw new Error(profile ? "账号尚未获准使用，请联系平台负责人" : "账号未完成建档，请联系平台负责人");
  }
  return toClientUser(profile);
}

export async function restoreSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session ? profileOf(data.session.user.id) : null;
}

function authFailure(error, fallback) {
  const code = error.code;
  const detail = error.message || "";
  if (code === "email_address_not_authorized" || /email address not authorized/i.test(detail)) {
    return new Error("邮件服务暂不支持向此邮箱发送确认信，请联系管理员检查发信配置。");
  }
  if (error.status === 429 || ["over_email_send_rate_limit", "over_request_rate_limit"].includes(code)) {
    return new Error("请求次数已达上限，请稍后重试。若已申请注册，请先检查邮箱和垃圾邮件。");
  }
  if (["email_provider_disabled", "signup_disabled"].includes(code)) return new Error("邮箱注册暂未开放，请联系管理员。");
  if (code === "weak_password") return new Error("密码强度不足，请使用更长的密码，包含字母、数字和符号。");
  if (code === "email_address_invalid") return new Error("请使用能收到确认邮件的有效邮箱。");
  if (["user_already_exists", "email_exists"].includes(code)) return new Error("该邮箱已注册，请切换到邮箱登录。");
  if (/database error/i.test(detail)) return new Error("注册建档失败，请重新选择指导导师或联系平台负责人。");
  if (/sending confirmation email/i.test(detail)) return new Error("确认邮件发送失败，请联系管理员检查邮件服务。");
  if (error.status === 0 || /failed to fetch|network/i.test(detail)) return new Error("暂时无法连接账号服务，请检查网络后重试。");
  return new Error(fallback);
}

// 注册页的公开目录只包含经审核的导师姓名与 ID。
export async function listRegistrationMentors() {
  const rows = await readProfile(supabase.rpc("list_registration_mentors"));
  return (rows || []).map(row => ({ id: row.id, name: row.real_name }));
}

export async function assignStudentMentor(studentId, mentorId) {
  const { error } = await supabase.rpc("assign_student_mentor", {
    p_student_id: studentId, p_mentor_id: mentorId,
  });
  if (error) throw new Error("未能分配导师，请刷新并核对双方账号和管理权限。");
  return { id: studentId, mentorId };
}

export async function registerByEmail({ email, password, name, accountType, mentorId }) {
  if (!["student", "mentor"].includes(accountType)) throw new Error("请选择学生或导师账号");
  if (accountType === "student" && !mentorId) throw new Error("请选择指导导师");
  const metadata = { real_name: name?.trim(), account_type: accountType };
  if (accountType === "student") metadata.mentor_id = mentorId;
  const { data, error } = await supabase.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { data: metadata },
  });
  if (error) throw authFailure(error, "注册未完成，请核对邮箱和密码后重试。");
  if (!data.user) throw new Error("注册服务未返回账号信息，请稍后重试。");
  // 开启邮箱确认时不读取业务表，也不假设已建立会话。
  return data.session ? profileOf(data.session.user.id) : null;
}

export async function resendConfirmation(email) {
  const { error } = await supabase.auth.resend({ type: "signup", email: email.trim().toLowerCase() });
  if (error) throw authFailure(error, "暂时无法重新发送确认邮件，请稍后重试。");
}

export async function loginByEmail({ email, password }) {
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) {
    if (error.code === "email_not_confirmed" || error.message.includes("Email not confirmed")) {
      throw Object.assign(new Error("请先点击确认邮件中的链接，再登录。"), { code: "email_not_confirmed" });
    }
    if (error.code === "invalid_credentials" || error.message.includes("Invalid login")) throw new Error("邮箱或密码不正确");
    throw authFailure(error, "登录未完成，请稍后重试。");
  }
  return profileOf(data.user.id);
}

// 敏感操作单独向 Auth 复核当前密码。临时会话不落盘，密码不发给业务函数。
async function withOwnerSession(password, change) {
  if (!password) throw new Error("请输入当前账号的密码。");
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.email) throw new Error("登录已失效，请重新登录。");
  const current = await profileOf(user.id);
  if (!current.isPlatformOwner) throw new Error("仅当前平台负责人可以操作。");
  const proof = createClient(url, anonKey, {
    auth: {
      storageKey: "ss-owner-" + window.crypto.randomUUID(),
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    },
  });
  const { data, error: authError } = await proof.auth.signInWithPassword({ email: user.email, password });
  if (authError) throw authFailure(authError, "当前密码验证失败，请重试。");
  try {
    if (data.user?.id !== user.id || !data.session) throw new Error("登录账号已变更，请刷新重试。");
    return await change(proof);
  } finally {
    await proof.auth.signOut({ scope: "local" }).catch(() => {});
  }
}

async function changeAccess(body, password) {
  return withOwnerSession(password, async proof => {
    const { data, error } = await proof.functions.invoke("platform-access", { body, timeout: 20000 });
    if (error) {
      const detail = await error.context?.json?.().catch(() => null);
      throw new Error(detail?.error || "未能确认权限变更，请刷新权限记录后核实。");
    }
    if (!data?.ok) throw new Error("未能确认权限变更，请刷新后核实。");
    return { id: body.mentorId };
  });
}

export function setPlatformManager(mentorId, enabled, password) {
  return changeAccess({ action: "manager", mentorId, enabled }, password);
}

export function transferPlatformOwner(mentorId, email, password) {
  return changeAccess({ action: "transfer", mentorId, email: email.trim().toLowerCase() }, password);
}

export function changeOwnerEmail(newEmail, password) {
  return withOwnerSession(password, async proof => {
    const email = newEmail.trim().toLowerCase();
    const { data, error } = await proof.auth.updateUser(
      { email }, { emailRedirectTo: window.location.origin + window.location.pathname }
    );
    if (error) throw authFailure(error, "邮箱更改未完成，请检查邮箱是否可用。");
    return { pending: data.user?.email?.toLowerCase() !== email, email };
  });
}

export async function listPlatformAccessLog() {
  const rows = await readProfile(supabase.rpc("platform_access_log"));
  return rows.map(row => ({
    action: row.action, actorName: row.actor_name, targetName: row.target_name, createdAt: row.created_at,
  }));
}

export async function countPendingRegistrations() {
  const { count, error } = await supabase.from("profiles").select("id", { count: "exact", head: true })
    .in("role", ["student", "mentor"]).eq("status", "pending");
  if (error) throw error;
  return count;
}

export async function listFormalUsers() {
  // 按固定顺序分批读取，避免超过接口默认行数时漏掉较早的申请和指导导师。
  const accounts = [];
  const size = 500;
  while (true) {
    const rows = await readProfile(supabase.from("profiles").select(profileColumns).in("role", ["student", "mentor"])
      .order("created_at", { ascending: false }).order("id").range(accounts.length, accounts.length + size - 1));
    accounts.push(...rows.map(toClientUser));
    if (rows.length < size) return accounts;
  }
}

export async function reviewUser(id, action) {
  if (!["approve", "reject"].includes(action)) throw new Error("审核操作无效");
  const status = action === "approve" ? "approved" : "rejected";
  const row = await readProfile(supabase.from("profiles").update({ status })
    .eq("id", id).eq("status", "pending").select("id, status").maybeSingle());
  if (!row) throw new Error("该申请已处理或当前账号没有审核权限");
  return row;
}

/* ---------- 学生核心数据（初心堂） ---------- */
export async function getOathStatus() {
  const me = await uid();
  const { data } = await supabase
    .from("oath_signatures")
    .select("rules_agreed, signed_at")
    .eq("student_id", me)
    .maybeSingle();
  return { signed: !!data, rules: data?.rules_agreed || [] };
}
export async function signOath() {
  const me = await uid();
  const { error } = await supabase.from("oath_signatures").insert({ student_id: me, rules_agreed: [] });
  if (error) throw new Error(error.message);
  return { signed: true };
}

export async function getThoughtNotes() {
  const me = await uid();
  const { data } = await supabase
    .from("thought_notes")
    .select("*")
    .eq("student_id", me)
    .order("created_at", { ascending: false });
  return (data || []).map((n) => ({
    id: n.id,
    title: n.title,
    content: n.content,
    status: n.status === "reviewed" ? (n.feedback ? "已批阅" : "请再想想") : "待批阅",
    feedback: n.feedback || "",
    createdAt: (n.created_at || "").slice(0, 10),
  }));
}
export async function submitThoughtNote({ title, content }) {
  const me = await uid();
  const { error } = await supabase
    .from("thought_notes")
    .insert({ student_id: me, title, content, status: "pending" });
  if (error) throw new Error(error.message);
  return { ok: true };
}

export async function getArchive() {
  const me = await uid();
  const { data } = await supabase
    .from("origin_archives")
    .select("content, sealed_at")
    .eq("student_id", me)
    .maybeSingle();
  return data
    ? { sealed: true, content: data.content, sealedAt: (data.sealed_at || "").slice(0, 10) }
    : { sealed: false, content: "" };
}
export async function sealArchive({ content }) {
  const me = await uid();
  const { error } = await supabase.from("origin_archives").insert({ student_id: me, content });
  if (error) throw new Error(error.message);
  return { sealed: true };
}

export async function getHardBoneRecords() {
  const me = await uid();
  const { data } = await supabase
    .from("hard_bone_records")
    .select("*")
    .eq("student_id", me)
    .order("created_at", { ascending: false });
  return (data || []).map((r) => ({
    id: r.id,
    outcome: r.outcome,
    content: r.content,
    date: (r.created_at || "").slice(0, 10),
  }));
}
export async function addHardBoneRecord({ outcome, content }) {
  const me = await uid();
  const { error } = await supabase.from("hard_bone_records").insert({ student_id: me, outcome, content });
  if (error) throw new Error(error.message);
  return { ok: true };
}

export async function getCognitiveProfile() {
  const me = await uid();
  const { data } = await supabase
    .from("cognitive_profiles")
    .select("baseline, current, saved")
    .eq("student_id", me)
    .maybeSingle();
  return data || { baseline: null, current: null, saved: false };
}
export async function submitCognitiveAnswers(current) {
  const me = await uid();
  const { data: old } = await supabase
    .from("cognitive_profiles")
    .select("baseline")
    .eq("student_id", me)
    .maybeSingle();
  const { error } = await supabase.from("cognitive_profiles").upsert({
    student_id: me,
    baseline: old?.baseline || current,
    current,
    saved: true,
  });
  if (error) throw new Error(error.message);
  return { saved: true };
}

export async function getVoices() {
  const { data } = await supabase
    .from("voice_wall_quotes")
    .select("quote, scene, tag")
    .eq("status", "published")
    .order("created_at", { ascending: false });
  return (data || []).map((v) => ({ text: v.quote, scene: v.scene, tag: v.tag }));
}
export async function addVoice({ text, tag, scene }) {
  const { error } = await supabase.from("voice_wall_quotes").insert({
    quote: text,
    scene,
    tag,
    status: "reviewing",
    submitted_by: await uid(),
  });
  if (error) throw new Error(error.message);
  return { ok: true };
}

/* ---------- 未接入：本地演示降级（页面不崩，控制台告警） ---------- */
export const getScientists = localFallback("getScientists", mock.getScientists);
export const getVideos = localFallback("getVideos", mock.getVideos);
export const saveVideo = localFallback("saveVideo", mock.saveVideo);
export const getPersons = localFallback("getPersons", mock.getPersons);
export const savePerson = localFallback("savePerson", mock.savePerson);
export const getModules = localFallback("getModules", mock.getModules);
export const getModule = localFallback("getModule", mock.getModule);
export const getLayer2Groups = localFallback("getLayer2Groups", mock.getLayer2Groups);
export const getLayer2Module = localFallback("getLayer2Module", mock.getLayer2Module);
export const getLayer3Direction = localFallback("getLayer3Direction", mock.getLayer3Direction);
export const getTrustTopics = localFallback("getTrustTopics", mock.getTrustTopics);
export const getLayer3Directions = localFallback("getLayer3Directions", mock.getLayer3Directions);
const projectColumns = `id, name, type, field, abstract, status, started_at,
  owner:profiles!projects_owner_id_fkey(real_name), mentor:profiles!projects_mentor_id_fkey(real_name, avatar_url)`;

function toProject(row) {
  return {
    id: row.id, name: row.name, type: row.type, field: row.field, abstract: row.abstract,
    start: row.started_at, status: row.status === "archived" ? "已归档" : "进行中",
    owner: row.owner?.real_name || "课题负责人",
    mentor: row.mentor && { name: row.mentor.real_name, avatar: row.mentor.avatar_url || "avatar-user.png" },
  };
}

export async function getProjects() {
  const { data, error } = await supabase.from("projects").select(projectColumns).order("created_at", { ascending: false });
  if (error) throw error;
  return data.map(toProject);
}

export async function getProject(id) {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return null;
  const { data, error } = await supabase.from("projects").select(projectColumns).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const [members, tasks] = await Promise.all([
    supabase.from("project_members").select("id, role, duty, profile:profiles!project_members_student_id_fkey(real_name, avatar_url)")
      .eq("project_id", id),
    supabase.from("project_tasks").select("id, title, due_date, done, assignee:profiles(real_name, avatar_url)")
      .eq("project_id", id).order("sort_order"),
  ]);
  if (members.error || tasks.error) throw members.error || tasks.error;

  return {
    ...toProject(data),
    members: members.data.map((member) => ({
      id: member.id, role: member.role, duty: member.duty,
      name: member.profile?.real_name || "课题成员", avatar: member.profile?.avatar_url || "avatar-user.png",
    })),
    tasks: tasks.data.map((task) => ({
      id: task.id, name: task.title, date: task.due_date, owner: task.assignee?.avatar_url || "avatar-user.png",
    })),
    todos: tasks.data.filter((task) => !task.done).map((task) => task.title),
    milestones: [], files: [], notes: [],
  };
}

const progressColumns = "id, project_id, student_id, summary, challenges, next_steps, submitted_at, feedback, feedback_at";

function toProjectProgress(row) {
  return {
    id: row.id, projectId: row.project_id, studentId: row.student_id,
    projectName: row.project?.name, studentName: row.student?.real_name,
    summary: row.summary, challenges: row.challenges, nextSteps: row.next_steps, submittedAt: row.submitted_at,
    feedback: row.feedback, feedbackAt: row.feedback_at,
  };
}

export async function getProjectProgress(projectId) {
  const { data, error } = await supabase.from("project_progress").select(progressColumns)
    .eq("project_id", projectId).order("submitted_at", { ascending: false }).order("id", { ascending: false });
  if (error) throw error;
  return data.map(toProjectProgress);
}

export async function submitProjectProgress(projectId, { id, summary, challenges, nextSteps }) {
  const { data, error } = await supabase.from("project_progress")
    .insert({ id, project_id: projectId, summary, challenges, next_steps: nextSteps }).select(progressColumns).single();
  if (error?.code === "23505") {
    const existing = await supabase.from("project_progress").select(progressColumns).eq("id", id).eq("project_id", projectId).maybeSingle();
    if (existing.data) return toProjectProgress(existing.data);
  }
  if (error) throw error;
  return toProjectProgress(data);
}

export async function getMentorProjectProgress() {
  const { data, error } = await supabase.from("project_progress")
    .select(`${progressColumns}, project:projects(name), student:profiles!project_progress_student_id_fkey(real_name)`)
    .order("submitted_at", { ascending: false }).order("id", { ascending: false });
  if (error) throw error;
  return data.map(toProjectProgress);
}

export async function submitProjectFeedback(id, feedback) {
  const { data, error } = await supabase.from("project_progress").update({ feedback }).eq("id", id).select(progressColumns).single();
  if (error) throw error;
  return toProjectProgress(data);
}

export const getGraduation = localFallback("getGraduation", mock.getGraduation);
export const updateGraduation = localFallback("updateGraduation", mock.updateGraduation);
export const linkDeliverable = localFallback("linkDeliverable", mock.linkDeliverable);
export const getMembers = localFallback("getMembers", mock.getMembers);
export const getAlumni = localFallback("getAlumni", mock.getAlumni);
export const getReviewQueue = localFallback("getReviewQueue", mock.getReviewQueue);
export const getReview = localFallback("getReview", mock.getReview);
export const submitReview = localFallback("submitReview", mock.submitReview);
export const getStudentCognitiveProfiles = localFallback("getStudentCognitiveProfiles", mock.getStudentCognitiveProfiles);
export const getSkillPacks = localFallback("getSkillPacks", mock.getSkillPacks);
export const grantSkillPack = localFallback("grantSkillPack", mock.grantSkillPack);
export const getSkillGrants = localFallback("getSkillGrants", mock.getSkillGrants);
export const getMentorWeekStatus = localFallback("getMentorWeekStatus", mock.getMentorWeekStatus);
