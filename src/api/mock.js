/* ============================================================
   Mock 数据层
   内存演示数据：师生登录、注册审核与各页面读写
   接入 Supabase 后整体替换为 api/supabase.js
   ============================================================ */

import { layer1Modules, moduleDemoContent, moduleBrief, layer2Groups, layer2Modules, layer3Directions, trustTopics } from "../data/modules";
import { scientists, personLibrary } from "../data/people";
import { videoLibrary, BILIBILI_LIBRARY } from "../data/videos";
import { projects, graduation } from "../data/projects";
import { voices, members, alumni, reviewQueue, studentCognitiveProfiles } from "../data/community";
import { cognitiveAxes } from "../data/chuxintang";

const delay = (ms = 200) => new Promise((r) => setTimeout(r, ms));

/* ---------- 师生演示账号 ---------- */
export const demoAccounts = [
  { id: "u1", username: "limingyuan", name: "李明远", role: "student", mentorId: "u2", grade: "环境工程 2022级", avatar: "avatar-user.png" },
  { id: "u2", username: "zhangtao", name: "张涛", role: "mentor", grade: "环境工程学院 · 教授", avatar: "avatar-2.png" },
  { id: "u4", username: "super-admin", name: "王晓林", role: "mentor", canManagePlatform: true, grade: "环境工程学院 · 教授", avatar: "avatar-6.png" },
].map(account => ({ status: "approved", mentorId: null, canManagePlatform: false, ...account }));

// 旧内容管理员保留原 ID，只有普通导师权限，不再出现在演示入口中。
const legacyMentor = {
  id: "u3", username: "content-admin", name: "林晓", role: "mentor", grade: "指导导师", avatar: "avatar-5.png",
  status: "approved", mentorId: null, canManagePlatform: false,
};

/* ---------- 内存数据库 ---------- */
const db = {
  users: [...demoAccounts, legacyMentor],
  oathSigned: false,
  thoughtNotes: [
    { id: "n1", title: "第一次上实验课后的想法", content: "老师说的『数据是什么就是什么』，比我想象的难做到。我看到一组『不好看』的数据时，第一反应是重测——但老师说先记录。", status: "通过", feedback: "记录真实的数据本身就是第一步，你已经开始做了。", createdAt: "2026-07-12" },
    { id: "n2", title: "关于选题的困惑", content: "大家都在做热点方向，但我发现自己更想搞清楚厂里出水荧光为什么波动——这算不算研究问题？", status: "请再想想", feedback: "这是一个很好的起点。试着去现场问一问：操作人员怎么解释这个波动？", createdAt: "2026-07-20" },
  ],
  archive: null,
  hardBones: [
    { id: "h1", outcome: "仍在啃", content: "EEM 散射扣除总是不干净，试了三种预处理组合，还是有余峰。", date: "2026-07-15" },
    { id: "h2", outcome: "啃下来了", content: "Origin 批量导出图表，查了三天文档，终于用模板一次搞定。", date: "2026-07-08" },
  ],
  cognitive: {
    baseline: { curiosity: 70, rigor: 58, critique: 40, hands: 62, express: 68, persist: 46 },
    current: { curiosity: 74, rigor: 62, critique: 52, hands: 66, express: 70, persist: 54 },
    saved: true,
  },
  videos: [...videoLibrary],
  persons: [...personLibrary],
  projects: JSON.parse(JSON.stringify(projects)),
  graduation: JSON.parse(JSON.stringify(graduation)),
  voices: [...voices],
  reviews: JSON.parse(JSON.stringify(reviewQueue)),
  skillGrants: [],
};

/* ---------- auth ---------- */
export function restoreDemoUser(id) {
  const account = db.users.find(user => user.id === id);
  return account ? { ...account } : null;
}

export async function login({ username, password: _password }) {
  await delay(300);
  const user = db.users.find((u) => u.username === username);
  if (!user) throw new Error("账号不存在，请使用下方演示账号登录");
  return { ...user };
}

export async function logout() {
  await delay(100);
  return true;
}

/* ---------- 本机模拟邮箱注册和导师审核 ---------- */
const FORMAL_USERS_KEY = "ss_formal_users";
const readFormalUsers = () => {
  try {
    return JSON.parse(localStorage.getItem(FORMAL_USERS_KEY)) || [];
  } catch {
    return [];
  }
};
const writeFormalUsers = (list) => localStorage.setItem(FORMAL_USERS_KEY, JSON.stringify(list));

// 模拟注册只在当前浏览器使用，避免把新密码明文留在本机。
async function demoPasswordHash(password, salt) {
  const encoder = new window.TextEncoder();
  const key = await window.crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await window.crypto.subtle.deriveBits({
    name: "PBKDF2", salt: encoder.encode(salt), iterations: 600000, hash: "SHA-256",
  }, key, 256);
  return window.btoa(String.fromCharCode(...new Uint8Array(bits)));
}

// 只有审核通过的师生可以进入课题成员目录。
export function listApprovedDemoProfiles(mentorId, members = new Set()) {
  return readFormalUsers()
    .filter(user => user.status === "approved" && ["student", "mentor"].includes(user.role))
    .filter(user => !mentorId || user.role === "mentor" || user.mentorId === mentorId || members.has(user.id))
    .map(({ id, name, role, grade, avatar }) => ({ id, name, role, grade, avatar }));
}

function registrationMentors(users) {
  return [...demoAccounts, ...users]
    .filter(user => user.status === "approved" && user.role === "mentor")
    .map(({ id, name }) => ({ id, name }));
}

export async function listRegistrationMentors() {
  return registrationMentors(readFormalUsers());
}

export async function registerByEmail({ email, password, name, accountType, mentorId }) {
  await delay(400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error("请输入正确的邮箱地址");
  if (!password || password.length < 6) throw new Error("密码至少 6 位");
  if (!["student", "mentor"].includes(accountType)) throw new Error("请选择学生或导师账号");
  const id = window.crypto.randomUUID();
  const passwordHash = await demoPasswordHash(password, id);
  const users = readFormalUsers();
  const mentor = accountType === "student" && registrationMentors(users).find(user => user.id === mentorId);
  if (accountType === "student" && !mentor) throw new Error("请选择已通过审核的指导导师");
  if (users.some((u) => u.email === email.trim().toLowerCase())) throw new Error("该邮箱已注册，请直接登录");
  const user = {
    id,
    email: email.trim().toLowerCase(),
    passwordHash,
    name: (name || "").trim() || email.split("@")[0],
    role: accountType,
    mentorId: mentor?.id ?? null,
    mentorName: mentor?.name ?? "",
    canManagePlatform: false,
    grade: accountType === "mentor" ? "指导导师" : "环境工程 · 新生",
    avatar: "avatar-user.png",
    mode: "formal",
    status: "pending",
    createdAt: new Date().toISOString().slice(0, 10),
  };
  users.push(user);
  writeFormalUsers(users);
  return publicProfile(user);
}

function withoutCredentials(user) {
  const { id, email, name, role, grade, avatar, mode, status, createdAt, mentorId, mentorName, canManagePlatform } = user;
  return {
    id, name, role, grade, avatar, mode, status, email: email || "", createdAt: createdAt || "",
    mentorId: mentorId ?? null, mentorName: mentorName || "", canManagePlatform: canManagePlatform === true,
  };
}

function publicProfile(user) {
  const profile = withoutCredentials(user);
  if (profile.status === "rejected") throw new Error("申请未通过，请联系负责审核的导师复核。");
  return profile;
}

export function restoreFormalUser(id) {
  const current = readFormalUsers().find(user => user.id === id);
  return current ? publicProfile(current) : null;
}

export async function loginByEmail({ email, password }) {
  await delay(400);
  const user = readFormalUsers().find((u) => u.email === (email || "").trim().toLowerCase());
  if (!user) throw new Error("该邮箱未注册，请先完成注册");
  // 兼容旧演示账号，成功登录后替换旧密码字段。
  const hash = await demoPasswordHash(password, user.id);
  if (user.passwordHash ? user.passwordHash !== hash : user.password !== password) throw new Error("密码不正确");
  if (!user.passwordHash) {
    const accounts = readFormalUsers();
    const current = accounts.find(item => item.id === user.id);
    if (!current || current.password !== password) throw new Error("账号已变更，请重新登录");
    delete current.password;
    current.passwordHash = hash;
    writeFormalUsers(accounts);
    return publicProfile(current);
  }
  return publicProfile(user);
}

function currentReviewer(users) {
  const id = JSON.parse(localStorage.getItem("ss_session") || "null")?.id;
  const actor = restoreDemoUser(id) || users.find(user => user.id === id);
  return actor?.role === "mentor" && actor.status === "approved" ? actor : null;
}

function canViewAccount(actor, user) {
  return actor?.canManagePlatform === true || (actor && user.role === "student" && user.mentorId === actor.id);
}

export async function listFormalUsers() {
  await delay(300);
  const users = readFormalUsers();
  const actor = currentReviewer(users);
  return [...users, ...demoAccounts]
    .filter(user => canViewAccount(actor, user))
    .map(withoutCredentials)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function reviewUser(id, action) {
  await delay(300);
  const users = readFormalUsers();
  const actor = currentReviewer(users);
  const u = users.find((x) => x.id === id);
  if (!u || u.status !== "pending" || id === actor?.id || !canViewAccount(actor, u)) {
    throw new Error("该申请已处理或当前账号没有审核权限");
  }
  if (!["approve", "reject"].includes(action)) throw new Error("审核操作无效");
  u.status = action === "approve" ? "approved" : "rejected";
  writeFormalUsers(users);
  return { id: u.id, status: u.status };
}

export async function assignStudentMentor(studentId, mentorId) {
  await delay(300);
  const users = readFormalUsers();
  if (!currentReviewer(users)?.canManagePlatform) throw new Error("需要平台管理权限才能调整指导导师");
  const student = users.find(user => user.id === studentId && user.role === "student");
  if (!student || !["pending", "approved"].includes(student.status)) throw new Error("无法为该学生调整指导导师");
  const mentor = registrationMentors(users).find(user => user.id === mentorId);
  if (!mentor) throw new Error("请选择已通过审核的指导导师");
  student.mentorId = mentor.id;
  student.mentorName = mentor.name;
  writeFormalUsers(users);
  return { id: student.id, mentorId: mentor.id };
}

/* ---------- 初心堂 ---------- */
export async function getOathStatus() {
  await delay(150);
  return { signed: db.oathSigned, rules: [] };
}
export async function signOath() {
  await delay(300);
  db.oathSigned = true;
  return { signed: true };
}

export async function getThoughtNotes() {
  await delay(200);
  return [...db.thoughtNotes];
}
export async function submitThoughtNote({ title, content }) {
  await delay(300);
  const note = { id: "n" + Date.now(), title, content, status: "待批阅", feedback: "", createdAt: new Date().toISOString().slice(0, 10) };
  db.thoughtNotes.unshift(note);
  return note;
}

export async function getArchive() {
  await delay(150);
  return db.archive;
}
export async function sealArchive({ content }) {
  await delay(300);
  db.archive = { content, sealedAt: new Date().toISOString().slice(0, 10), returned: false };
  return db.archive;
}

export async function getHardBoneRecords() {
  await delay(200);
  return [...db.hardBones];
}
export async function addHardBoneRecord({ outcome, content }) {
  await delay(300);
  const record = { id: "h" + Date.now(), outcome, content, date: new Date().toISOString().slice(0, 10) };
  db.hardBones.unshift(record);
  return record;
}

export async function getCognitiveProfile() {
  await delay(150);
  return { axes: cognitiveAxes, ...db.cognitive };
}
export async function submitCognitiveAnswers(current) {
  await delay(300);
  db.cognitive.current = current;
  db.cognitive.saved = true;
  return db.cognitive;
}

export async function getScientists() {
  await delay(200);
  return [...scientists];
}

/* ---------- 内容 ---------- */
export async function getVideos() {
  await delay(200);
  return [...db.videos];
}
export async function saveVideo(video) {
  await delay(300);
  if (video.id) {
    const i = db.videos.findIndex((v) => v.id === video.id);
    if (i >= 0) db.videos[i] = { ...db.videos[i], ...video };
  } else {
    db.videos.unshift({ ...video, id: "v" + Date.now() });
  }
  return video;
}

export async function getPersons() {
  await delay(200);
  return [...db.persons];
}
export async function savePerson(person) {
  await delay(300);
  if (person.id) {
    const i = db.persons.findIndex((p) => p.id === person.id);
    if (i >= 0) db.persons[i] = { ...db.persons[i], ...person };
  } else {
    db.persons.unshift({ ...person, id: "p" + Date.now() });
  }
  return person;
}

/* 模块详情：模块自带 detail 优先（第2层已配六段内容），
   否则用演示内容（科技论文绘图）或通用空壳，再按模块用 B 站视频库填充 */
function withVideos(m) {
  const detail = m.detail || (m.id === "paper-figure" ? moduleDemoContent : moduleBrief(m));
  const lib = BILIBILI_LIBRARY[m.id];
  if (!lib) return { ...m, detail };
  const libVideos = {
    must: lib.filter((v) => v.level === "必看").map(({ level: _l, ...rest }) => rest),
    optional: lib.filter((v) => v.level === "需要时再看").map(({ level: _l, ...rest }) => rest),
  };
  // 自带视频保留（如科技论文绘图），否则用 B 站库
  const videos = detail.videos.must.length ? detail.videos : libVideos;
  return { ...m, detail: { ...detail, videos } };
}

export async function getModules() {
  await delay(200);
  return layer1Modules.map(withVideos);
}
export async function getModule(id) {
  await delay(200);
  const m = layer1Modules.find((x) => x.id === id) || layer2Modules.find((x) => x.id === id);
  if (!m) throw new Error("模块不存在");
  return withVideos(m);
}
export async function getLayer2Groups() {
  await delay(200);
  // 群结构 + 完整模块字段（type/hours/acceptance/tag）合并返回
  return layer2Groups.map((g) => ({
    ...g,
    modules: g.modules.map(({ id, name }) => {
      const full = layer2Modules.find((m) => m.id === id);
      return full || { id, name };
    }),
  }));
}
export async function getLayer2Module(id) {
  await delay(200);
  const m = layer2Modules.find((x) => x.id === id);
  if (!m) throw new Error("模块不存在");
  return withVideos(m);
}
export async function getLayer3Direction(id) {
  await delay(200);
  const d = layer3Directions.find((x) => x.id === id);
  if (!d) throw new Error("方向不存在");
  return d;
}
export async function getTrustTopics() {
  await delay(150);
  return trustTopics;
}
export async function getLayer3Directions() {
  await delay(150);
  return layer3Directions;
}

/* ---------- 大创 ---------- */
export async function getProjects() {
  await delay(200);
  return db.projects.map(({ id, name, type, owner, start, status, abstract, field }) => ({
    id, name, type, owner, start, status, abstract, field,
  }));
}
export async function getProject(id) {
  await delay(200);
  return db.projects.find((p) => p.id === id);
}

const projectProgressPrefix = "ss_project_progress:";

function readProjectProgress() {
  return Object.keys(localStorage).filter((key) => key.startsWith(projectProgressPrefix))
    .map((key) => JSON.parse(localStorage.getItem(key))).filter(Boolean)
    .sort((left, right) => right.submittedAt.localeCompare(left.submittedAt) || right.id.localeCompare(left.id));
}

export async function getProjectProgress(projectId, student) {
  return readProjectProgress().filter((entry) => entry.projectId === projectId && entry.studentId === student.id);
}

export async function submitProjectProgress(projectId, { id, summary, challenges, nextSteps }, student) {
  const project = db.projects.find((item) => item.id === projectId);
  if (!project || student.role !== "student" || !summary.trim() || !nextSteps.trim()) {
    throw new Error("请检查课题和中期进展内容");
  }
  const key = `${projectProgressPrefix}${id}`;
  const existing = JSON.parse(localStorage.getItem(key));
  if (existing?.studentId === student.id && existing.projectId === projectId) return existing;
  if (existing) throw new Error("此进展记录已存在");

  const entry = {
    id, projectId, projectName: project.name, studentId: student.id, studentName: student.name,
    summary, challenges, nextSteps, submittedAt: new Date().toISOString(), feedback: "", feedbackAt: null,
  };
  localStorage.setItem(key, JSON.stringify(entry));
  return entry;
}

export async function getMentorProjectProgress(mentor) {
  if (mentor.role !== "mentor") return [];
  const assignedProjects = db.projects.filter((project) => project.mentor.id === mentor.id);
  return readProjectProgress().filter((entry) => assignedProjects.some((project) => project.id === entry.projectId));
}

export async function submitProjectFeedback(id, feedback, mentor) {
  const key = `${projectProgressPrefix}${id}`;
  const entry = JSON.parse(localStorage.getItem(key));
  const project = db.projects.find((item) => item.id === entry?.projectId);
  if (mentor.role !== "mentor" || project?.mentor.id !== mentor.id || !feedback.trim()) throw new Error("无法提交导师反馈");
  if (entry.feedback === feedback) return entry;
  Object.assign(entry, { feedback, feedbackAt: new Date().toISOString() });
  localStorage.setItem(key, JSON.stringify(entry));
  return entry;
}

/* ---------- 毕设 ---------- */
export async function getGraduation() {
  await delay(200);
  return db.graduation;
}
export async function updateGraduation(patch) {
  await delay(200);
  db.graduation = { ...db.graduation, ...patch };
  return db.graduation;
}
export async function linkDeliverable(directionId) {
  await delay(300);
  const d = { A: "论文写作", B: "专利撰写", C: "软件/程序开发", D: "硬件与感知" }[directionId];
  // 返回新对象（引用变化触发响应式更新）
  db.graduation = { ...db.graduation, linkedDeliverables: [`${d}（已关联）`] };
  return db.graduation;
}

/* ---------- 原话墙 ---------- */
export async function getVoices() {
  await delay(200);
  return [...db.voices];
}
export async function addVoice({ text, tag, scene }) {
  await delay(300);
  const v = { text, tag, scene, date: new Date().toISOString().slice(0, 10) };
  db.voices.unshift(v);
  return v;
}

/* ---------- 成员 / 师兄师姐 ---------- */
export async function getMembers() {
  await delay(200);
  return [...members];
}
export async function getAlumni() {
  await delay(200);
  return [...alumni];
}

/* ---------- 导师端 ---------- */
export async function getReviewQueue() {
  await delay(200);
  return [...db.reviews];
}
export async function getReview(id) {
  await delay(200);
  const r = db.reviews.find((x) => x.id === id);
  // 返回副本，保证引用变化触发响应式更新
  return r ? { ...r } : null;
}
export async function submitReview(id, { verdict, feedback }) {
  await delay(300);
  const r = db.reviews.find((x) => x.id === id);
  if (r) {
    r.status = verdict === "ok" ? "已通过" : "已请学生再想想";
    r.verdict = verdict;
    r.feedback = feedback;
  }
  // 返回副本，确保引用变化触发响应式更新
  return r ? { ...r } : null;
}

export async function getStudentCognitiveProfiles() {
  await delay(200);
  return studentCognitiveProfiles;
}

export const skillPacks = [
  { id: "sp1", name: "论文写作技能包", desc: "初稿完成后的结构检查与对照（不可用于生成）", require: "学生已完成完整初稿" },
  { id: "sp2", name: "专利撰写技能包", desc: "权利要求层次与保护范围检查", require: "学生已完成初稿" },
  { id: "sp3", name: "数据核查技能包", desc: "单位、区间、显著性检查", require: "学生已提交数据记录" },
];
export async function getSkillPacks() {
  await delay(150);
  return skillPacks;
}
export async function grantSkillPack({ student, packId, note }) {
  await delay(300);
  const pack = skillPacks.find((p) => p.id === packId);
  db.skillGrants.push({ student, packId, packName: pack?.name, note, source: "mentor-grant", grantedAt: new Date().toISOString() });
  return { ok: true, grants: [...db.skillGrants] };
}
export async function getSkillGrants() {
  await delay(150);
  return [...db.skillGrants];
}

export async function getMentorWeekStatus() {
  await delay(200);
  return {
    pendingReviews: db.reviews.filter((r) => r.status === "待批阅").length,
    newThoughtNotes: 3,
    skillPackGrants: db.skillGrants.length,
    studentsActive: 12,
    weekSummary: [
      { day: "周一", items: ["批阅 2 份思想札记", "确认 1 个开题方向"] },
      { day: "周二", items: ["实验室安全检查", "技能包授权 1 次"] },
      { day: "周三", items: ["大创中期材料预审"] },
      { day: "周四", items: ["毕设选题谈话 2 人次"] },
      { day: "周五", items: ["原话墙审核 3 条"] },
    ],
  };
}
