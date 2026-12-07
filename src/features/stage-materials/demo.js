import { read, transaction } from "../projects/demo-db";
import { isMember, canReview } from "../projects/demo";

function canReadFiles(project, stage, user) {
  return isMember(project, user) || canReview(project, stage, user) ||
    (user?.role === "mentor" && project?.mentor_id === user.id);
}
export async function uploadStageFile(projectId, stage, { id, file }, user, onProgress) {
  await transaction(["projects", "files", "blobs"], "readwrite", async tx => {
    const project = await read(tx.objectStore("projects").get(projectId));
    if (!isMember(project, user)) throw new Error("仅项目学生可上传材料。");
    const files = tx.objectStore("files");
    if (await read(files.get(id))) return;
    tx.objectStore("blobs").add(file, id);
    files.add({ id, project_id: projectId, stage_id: stage, uploaded_by: user.id,
      uploaded_at: new Date().toISOString(), file_name: file.name, file_path: "demo/" + id, submission_id: null });
  });
  onProgress(100);
}
export async function getStageMaterials(projectId, stage, user) {
  return transaction(["projects", "files", "submissions"], "readonly", async tx => {
    const project = await read(tx.objectStore("projects").get(projectId));
    const student = isMember(project, user);
    if (!canReadFiles(project, stage, user)) throw new Error("无权查看此阶段。");
    const key = [projectId, stage];
    const [files, history] = await Promise.all(["files", "submissions"]
      .map(name => read(tx.objectStore(name).index("stage").getAll(key))));
    return { drafts: student ? files.filter(f => !f.submission_id) : [],
      history: history.sort((a,b) => b.version - a.version)
        .map(s => ({ ...s, files: files.filter(f => f.submission_id === s.id) })) };
  });
}
export async function submitStageMaterials(projectId, stage, id, fileIds, user, requirement) {
  return transaction(["projects", "files", "submissions"], "readwrite", async tx => {
    const project = await read(tx.objectStore("projects").get(projectId));
    if (!isMember(project, user) || !fileIds.length) throw new Error("请选择本项目的已上传材料。");
    const submissions = tx.objectStore("submissions");
    const files = tx.objectStore("files");
    const existing = await read(submissions.get(id));
    const chosen = await Promise.all(fileIds.map(key => read(files.get(key))));
    if (existing && existing.project_id === projectId && existing.stage_id === stage
      && existing.submitted_by === user.id && chosen.every(f => f?.submission_id === id)
      && existing.fileIds.length === fileIds.length && new Set(fileIds).size === fileIds.length
      && existing.requirement_snapshot?.revision === requirement?.revision
      && Object.keys(existing.requirement_files || {}).length === Object.keys(requirement?.files || {}).length
      && Object.entries(existing.requirement_files || {}).every(([key, value]) => requirement?.files?.[key] === value)) return existing;
    if (existing || new Set(fileIds).size !== fileIds.length || chosen.some(f =>
      !f || f.project_id !== projectId || f.stage_id !== stage || f.submission_id)) {
      throw new Error("材料已变更，请刷新后重新选择。");
    }
    const config = stage === "midterm" ? project.stages.find(s => s.kind === "midterm" && s.published_at) : null;
    if (config?.revision !== requirement?.revision) throw new Error("阶段要求已更新，请刷新。");
    if (config && (Object.keys(requirement.files).length !== config.materials.length ||
      config.materials.some(label => !fileIds.includes(requirement.files[label])))) throw new Error("请为每项要求选择本次附件。");
    const versions = await read(submissions.index("stage").getAll([projectId, stage]));
    const entry = { id, project_id: projectId, stage_id: stage, submitted_by: user.id, submitter_name: user.name,
      version: versions.reduce((max, s) => Math.max(max, s.version), 0) + 1,
      submitted_at: new Date().toISOString(), status: "pending", requirement_snapshot: config || null, requirement_files: requirement?.files || null, fileIds };
    submissions.add(entry);
    chosen.forEach(f => files.put({ ...f, submission_id: id }));
    return entry;
  });
}
export async function localDownload(item, user) {
  const blob = await transaction(["projects", "files", "blobs"], "readonly", async tx => {
    const f = await read(tx.objectStore("files").get(item.id));
    const project = f && await read(tx.objectStore("projects").get(f.project_id));
    if (!project || !(isMember(project, user) || (f.submission_id && canReadFiles(project, f.stage_id, user)))) {
      throw new Error("无权下载材料。");
    }
    return read(tx.objectStore("blobs").get(f.id));
  });
  if (!blob) throw new Error("未找到文件。");
  return window.URL.createObjectURL(blob);
}
export async function listPendingStageSubmissions(user) {
  return transaction(["projects", "submissions"], "readonly", async tx => {
    const projects = await read(tx.objectStore("projects").getAll());
    const rows = await read(tx.objectStore("submissions").getAll());
    const latest = new Map();
    for (const row of rows) {
      const key = row.project_id + "/" + row.stage_id;
      if (canReview(projects.find(p => p.id === row.project_id), row.stage_id, user) &&
        (!latest.has(key) || latest.get(key).version < row.version)) latest.set(key, row);
    }
    return [...latest.values()].filter(row => row.status === "pending")
      .map(row => ({ ...row, project_name: projects.find(p => p.id === row.project_id).name }))
      .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  });
}

export async function reviewStageSubmission(entry, status, feedback, user) {
  return transaction(["projects", "submissions"], "readwrite", async tx => {
    const project = await read(tx.objectStore("projects").get(entry.project_id));
    const store = tx.objectStore("submissions");
    const versions = await read(store.index("stage").getAll([entry.project_id, entry.stage_id]));
    const current = versions.sort((a,b) => b.version - a.version)[0];
    if (!canReview(project, entry.stage_id, user) || current?.id !== entry.id || current.status !== "pending") {
      throw new Error("该提交已更新或无审核权限，请刷新。");
    }
    Object.assign(current, { status, review_feedback: feedback, reviewed_by: user.id, reviewed_at: new Date().toISOString() });
    store.put(current);
    return current;
  });
}
