import { useMock } from "../../api";
import { supabase } from "../../api/supabase";
import * as demo from "./demo";

export const stages = { opening: "开题", midterm: "中期检查", final: "结题" };
export const statusNames = { pending: "待审", approved: "已通过", returned: "已退回" };

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

export async function getStageMaterials(projectId, stage, user) {
  if (useMock) return demo.getStageMaterials(projectId, stage, user);
  const [drafts, history] = await Promise.all([
    supabase.from("project_stage_files").select("*").eq("project_id", projectId)
      .eq("stage_id", stage).is("submission_id", null).order("uploaded_at").then(unwrap),
    supabase.from("project_stage_submissions").select("*, files:project_stage_files(*)")
      .eq("project_id", projectId).eq("stage_id", stage).order("version", { ascending: false }).then(unwrap),
  ]);
  return { drafts, history };
}

function putFile(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new window.XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.timeout = 10 * 60 * 1000;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total) onProgress(Math.min(99, Math.floor(e.loaded * 100 / e.total)));
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new Error("上传中断，请重试。"));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error("文件上传失败，请重试。"));
      }
    };
    const body = new window.FormData();
    body.append("cacheControl", "3600");
    body.append("", file, "material");
    xhr.send(body);
  });
}

export async function uploadStageFile(projectId, stage, item, user, onProgress) {
  const { id, file } = item;
  if (!file.size) throw new Error("不能上传空文件。");
  onProgress(0);
  if (useMock) return demo.uploadStageFile(projectId, stage, item, user, onProgress);
  function register() {
    return supabase.rpc("register_stage_file", {
      p_id: id, p_project: projectId, p_stage: stage, p_name: file.name, p_path: item.path,
    });
  }
  // A retry after a lost PUT response first checks the previous object.
  if (item.path) {
    const existing = await register();
    if (!existing.error) {
      onProgress(100);
      return;
    }
    if (existing.error.message !== "存储中未找到有效文件") throw existing.error;
  }
  const signed = unwrap(await supabase.functions.invoke("storage-signed", {
    body: { folder: `stage-materials/${projectId}/${stage}/${id}`, fileName: "material", mimeType: file.type },
  }));
  item.path = signed.path;
  await putFile(signed.signedUrl, file, onProgress);
  unwrap(await register());
}

export async function submitStageMaterials(projectId, stage, id, fileIds, user) {
  if (useMock) return demo.submitStageMaterials(projectId, stage, id, fileIds, user);
  const submission = unwrap(await supabase.rpc("submit_stage_materials", {
    p_id: id, p_project: projectId, p_stage: stage, p_files: fileIds,
  }).single());

  // The submission is committed. A slow or failed notification must not delay its confirmation.
  void supabase.functions.invoke("innovation-notify", {
    body: {
      event: "submitted", projectId: submission.project_id,
      stageId: submission.stage_id, submissionId: submission.id,
    },
  }).then(unwrap).catch(error => console.warn("导师通知发送失败", error.message));
  return submission;
}

export async function downloadStageFile(file, user) {
  const url = useMock ? await demo.localDownload(file, user)
    : unwrap(await supabase.storage.from("shangshan-files").createSignedUrl(file.file_path, 60)).signedUrl;
  const target = new window.URL(url);
  if (!useMock) target.searchParams.set("download", file.file_name);
  const link = document.createElement("a");
  link.href = target.href;
  link.download = file.file_name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (useMock) setTimeout(() => window.URL.revokeObjectURL(url), 60000);
}

// D 组待审列表入口。数据库仅返回当前导师指导项目每个阶段的最新待审版本。
export async function listPendingStageSubmissions(user) {
  if (useMock) return demo.listPendingStageSubmissions(user);
  return unwrap(await supabase.from("project_stage_pending_review").select("*")
    .order("submitted_at", { ascending: false }));
}
