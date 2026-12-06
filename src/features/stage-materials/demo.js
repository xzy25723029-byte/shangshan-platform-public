import { projects } from "../../data/projects";

let database;
function open() {
  if (!database) database = new Promise((resolve, reject) => {
    const req = window.indexedDB.open("ss-stage-materials", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ["files", "submissions"]) {
        db.createObjectStore(name, { keyPath: "id" }).createIndex("stage", ["project_id", "stage_id"]);
      }
      db.createObjectStore("blobs");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { database = undefined; reject(req.error); };
  });
  return database;
}
function read(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transaction(names, mode, run) {
  const tx = (await open()).transaction(names, mode);
  const complete = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error("材料保存失败"));
  });
  try {
    const result = await run(tx);
    await complete;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* already finished */ }
    await complete.catch(() => {});
    throw error;
  }
}

function canSubmit(id, user) {
  const project = projects.find(p => p.id === id);
  return project && user?.role === "student" && (user.id === "u1" || project.members.some(m => m.name === user.name));
}
function isMentor(id, user) {
  return user?.role === "mentor" && projects.some(p => p.id === id && p.mentor?.id === user.id);
}
export async function uploadStageFile(projectId, stage, { id, file }, user, onProgress) {
  if (!canSubmit(projectId, user)) throw new Error("仅项目学生可上传材料。");
  await transaction(["files", "blobs"], "readwrite", async tx => {
    const files = tx.objectStore("files");
    if (await read(files.get(id))) return;
    tx.objectStore("blobs").add(file, id);
    files.add({ id, project_id: projectId, stage_id: stage, uploaded_by: user.id,
      uploaded_at: new Date().toISOString(), file_name: file.name, file_path: "demo/" + id, submission_id: null });
  });
  onProgress(100);
}
export async function getStageMaterials(projectId, stage, user) {
  const student = canSubmit(projectId, user);
  if (!student && !isMentor(projectId, user)) throw new Error("无权查看此项目。");
  return transaction(["files", "submissions"], "readonly", async tx => {
    const key = [projectId, stage];
    const [files, history] = await Promise.all(["files", "submissions"]
      .map(name => read(tx.objectStore(name).index("stage").getAll(key))));
    return { drafts: student ? files.filter(f => !f.submission_id) : [],
      history: history.sort((a,b) => b.version - a.version)
        .map(s => ({ ...s, files: files.filter(f => f.submission_id === s.id) })) };
  });
}
export async function submitStageMaterials(projectId, stage, id, fileIds, user) {
  if (!canSubmit(projectId, user) || !fileIds.length) throw new Error("请选择本项目的已上传材料。");
  return transaction(["files", "submissions"], "readwrite", async tx => {
    const submissions = tx.objectStore("submissions");
    const files = tx.objectStore("files");
    const existing = await read(submissions.get(id));
    const chosen = await Promise.all(fileIds.map(key => read(files.get(key))));
    if (existing && existing.project_id === projectId && existing.stage_id === stage
      && existing.submitted_by === user.id && chosen.every(f => f?.submission_id === id)
      && existing.fileIds.length === new Set(fileIds).size) return existing;
    if (existing || new Set(fileIds).size !== fileIds.length || chosen.some(f =>
      !f || f.project_id !== projectId || f.stage_id !== stage || f.submission_id)) {
      throw new Error("材料已变更，请刷新后重新选择。");
    }
    const versions = await read(submissions.index("stage").getAll([projectId, stage]));
    const entry = { id, project_id: projectId, stage_id: stage, submitted_by: user.id, submitter_name: user.name,
      version: versions.reduce((max, s) => Math.max(max, s.version), 0) + 1,
      submitted_at: new Date().toISOString(), status: "pending", fileIds };
    submissions.add(entry);
    chosen.forEach(f => files.put({ ...f, submission_id: id }));
    return entry;
  });
}
export async function localDownload(item, user) {
  const blob = await transaction(["files", "blobs"], "readonly", async tx => {
    const f = await read(tx.objectStore("files").get(item.id));
    if (!f || !(canSubmit(f.project_id, user) || (f.submission_id && isMentor(f.project_id, user)))) {
      throw new Error("无权下载材料。");
    }
    return read(tx.objectStore("blobs").get(f.id));
  });
  if (!blob) throw new Error("未找到文件。");
  return window.URL.createObjectURL(blob);
}
export async function listPendingStageSubmissions(user) {
  const rows = await transaction(["submissions"], "readonly", tx => read(tx.objectStore("submissions").getAll()));
  const latest = new Map();
  for (const s of rows) {
    const key = s.project_id + "/" + s.stage_id;
    if (isMentor(s.project_id, user) && (!latest.has(key) || latest.get(key).version < s.version)) latest.set(key, s);
  }
  return [...latest.values()].filter(s => s.status === "pending").sort((a,b) => b.submitted_at.localeCompare(a.submitted_at));
}
