import { seedProjects } from "./demo-directory";

let database;
function open() {
  if (!database) database = new Promise((resolve, reject) => {
    const req = window.indexedDB.open("ss-stage-materials", 2);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (event.oldVersion < 1) {
        for (const name of ["files", "submissions"]) {
          db.createObjectStore(name, { keyPath: "id" }).createIndex("stage", ["project_id", "stage_id"]);
        }
        db.createObjectStore("blobs");
      }
      const records = db.createObjectStore("projects", { keyPath: "id" });
      seedProjects().forEach(project => records.add(project));
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { database = undefined; reject(req.error); };
  });
  return database;
}
export function read(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function transaction(names, mode, run) {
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
