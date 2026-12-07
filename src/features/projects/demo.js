import { read, transaction } from "./demo-db";
import { directory } from "./demo-directory";

export function isMember(project, user) {
  return user?.role === "student" && project?.members.some(person => person.id === user.id);
}
export function reviewer(project, stage) {
  const requirements = stage === "midterm" && project?.stages.find(s => s.kind === "midterm" && s.published_at);
  return requirements?.reviewer_id || project?.mentor_id;
}
export function canReview(project, stage, user) {
  return !!project && user?.role === "mentor" && reviewer(project, stage) === user.id;
}
function manager(project, user) {
  return ["admin", "super_admin"].includes(user.role) || (user.role === "mentor" && project.mentor_id === user.id);
}
function visible(project, user) {
  return manager(project, user) || isMember(project, user) || canReview(project, "midterm", user);
}
function ensure(value, message) {
  if (!value) throw new Error(message);
}
function assign(project, values, user) {
  const person = (id, role) => directory.find(p => p.id === id && p.role === role);
  const mentor = person(values.mentor_id, "mentor");
  const owner = person(values.owner_id, "student");
  ensure(mentor && owner && (user.role !== "mentor" || mentor.id === user.id), "请选择可分配的成员和导师。");
  const members = [...new Set([owner.id, ...values.student_ids])].map(id => {
    const student = person(id, "student");
    ensure(student, "请选择名单内的学生。");
    return { ...project.members.find(m => m.id === id), id, name: student.name, role: id === owner.id ? "负责人" : "成员" };
  });
  Object.assign(project, { members, owner_id: owner.id, owner_name: owner.name, mentor_id: mentor.id, mentor_name: mentor.name });
  for (const task of project.tasks) {
    if (task.assignee_id !== mentor.id && !members.some(m => m.id === task.assignee_id)) task.assignee_id = null;
  }
}
function stageStatus(stage, latest) {
  if (stage.kind === "milestone") return stage.milestone_status;
  if (!stage.published_at) return "draft";
  if (!latest?.requirement_snapshot) return "planned";
  if (latest.status === "returned") return "needs_revision";
  return latest.status === "approved" || stage.completion_rule === "on_submission" ? "completed" : "awaiting_review";
}
export async function demoWorkflow(user, operation, payload) {
  const reads = ["list", "detail", "directory"].includes(operation);
  return transaction(["projects", "submissions"], reads ? "readonly" : "readwrite", async tx => {
    const store = tx.objectStore("projects");
    if (operation === "directory") {
      ensure(["admin", "super_admin", "mentor"].includes(user.role), "无权查询分配名单。");
      return { viewer_id: user.id, people: directory };
    }
    if (operation === "list") {
      const query = (payload.query || "").trim().toLowerCase();
      return (await read(store.getAll()))
        .filter(p => visible(p, user) && [p.name, p.field, p.type].join(" ").toLowerCase().includes(query))
        .map(({ id, name, field, type, abstract, status, started_at, mentor_name, owner_name }) =>
          ({ id, name, field, type, abstract, status, started_at, mentor_name, owner_name }));
    }
    if (operation === "create") {
      ensure(["admin","super_admin","mentor"].includes(user.role) && payload.name.trim(), "无权创建课题或名称为空。");
      const { id, name, type, field, abstract, started_at } = payload;
      const project = { id, name, type, field, abstract, started_at, status: "active", members: [], tasks: [], stages: [] };
      assign(project, payload, user);
      store.add(project);
      return { id };
    }
    const project = await read(store.get(payload.project_id));
    if (!project || !visible(project, user)) {
      if (operation === "detail") return null;
      throw new Error("无法访问此项目。");
    }
    const manages = manager(project, user);
    const history = await read(tx.objectStore("submissions").index("stage").getAll([project.id, "midterm"]));
    const latest = history.sort((a,b) => b.version - a.version)[0];
    if (operation === "detail") {
      return { ...project, can_manage: manages, can_submit: isMember(project, user),
        stages: project.stages.filter(stage => manages || stage.published_at).map(stage => ({
          ...stage, status: stageStatus(stage, latest),
          overdue: !!stage.published_at && !!stage.due_date && stage.due_date < new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date())
            && !["completed", "awaiting_review"].includes(stageStatus(stage, latest)),
          has_requirements_submission: !!latest?.requirement_snapshot,
          reviewer_name: directory.find(p => p.id === stage.reviewer_id)?.name,
        })),
        tasks: project.tasks.map(task => ({ ...task, can_update: manages || (isMember(project, user) && task.assignee_id === user.id),
          assignee_name: directory.find(p => p.id === task.assignee_id)?.name })),
      };
    }
    if (operation === "task_status") {
      const task = project.tasks.find(t => t.id === payload.id);
      ensure(task && (manages || (isMember(project, user) && task.assignee_id === user.id)), "无权更新这项任务。");
      ensure(["todo","in_progress","done"].includes(payload.status), "任务状态无效。");
      task.status = payload.status;
    } else {
      ensure(manages, "仅课题管理人员可执行此操作。");
      if (operation === "assign") assign(project, payload, user);
      else if (operation === "save_task") {
        const task = { id: payload.id, title: payload.name, status: payload.status,
          stage_id: payload.stage_id || null, assignee_id: payload.assignee_id || null, due_date: payload.due_date || null };
        ensure(task.title.trim() && ["todo","in_progress","done"].includes(task.status), "任务名称或状态无效。");
        ensure(!task.stage_id || project.stages.some(s => s.id === task.stage_id && s.published_at), "请选择已发布阶段。");
        ensure(!task.assignee_id || task.assignee_id === project.mentor_id || project.members.some(m => m.id === task.assignee_id), "请选择课题成员。");
        const existing = project.tasks.find(t => t.id === task.id);
        if (existing) Object.assign(existing, task); else project.tasks.push(task);
      } else if (operation === "save_midterm" || operation === "save_milestone") {
        const midterm = operation === "save_midterm";
        const existing = project.stages.find(s => midterm ? s.kind === "midterm" : s.id === payload.id);
        if (midterm) {
          ensure(!latest?.requirement_snapshot, "已经收到材料，当前阶段要求已固定。");
          ensure(!existing || (existing.id === payload.id && existing.revision === payload.revision), "要求已更新，请刷新。");
          ensure(!existing?.published_at || payload.publish, "已发布的要求需要重新发布。");
          ensure(payload.materials.length <= 20 && new Set(payload.materials).size === payload.materials.length &&
            payload.materials.every(m => m.trim() && m.length <= 120), "请检查材料名称。");
          if (payload.publish) ensure(payload.materials.length && payload.due_date && payload.criteria &&
            directory.some(p => p.id === payload.reviewer_id && p.role === "mentor") &&
            ["on_approval","on_submission"].includes(payload.completion_rule), "请填写材料、截止日期、审核人和完成规则。");
        }
        const stage = { ...payload, kind: midterm ? "midterm" : "milestone", name: midterm ? "中期检查" : payload.name,
          milestone_status: payload.status, revision: (existing?.revision || 0) + 1,
          published_at: !midterm || payload.publish ? new Date().toISOString() : null };
        if (existing) Object.assign(existing, stage); else project.stages.push(stage);
      } else throw new Error("未知的课题操作。");
    }
    store.put(project);
    return { id: payload.id || project.id };
  });
}
