import { useMock } from "./index";
import { supabase } from "./supabase";

async function call(operation, payload, user) {
  if (useMock && import.meta.env.DEV) {
    const response = await fetch("/__innovation", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Local-Innovation-User": user?.id || "" },
      body: JSON.stringify({ operation, payload }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result.data;
  }
  if (useMock) throw new Error("请使用本地开发服务，或配置 Supabase 后重新构建。");
  if (operation === "evaluate") {
    const { data, error } = await supabase.functions.invoke("project-evaluation", { body: payload });
    if (error) {
      const result = await error.context?.json?.().catch(() => null);
      throw new Error(result?.error || "Grok 评估暂时不可用。");
    }
    return data;
  }
  const { data, error } = await supabase.rpc("innovation_workflow", { operation, payload });
  if (error) throw new Error(error.message);
  return data;
}

export function innovationApi(user) {
  return (operation, payload = {}) => call(operation, payload, user);
}

export function toProgress(row) {
  if (!row) throw new Error("未能确认进展记录。");
  return {
    id: row.id, projectId: row.project_id, studentId: row.student_id,
    projectName: row.project_name, studentName: row.student_name,
    summary: row.summary, challenges: row.challenges, nextSteps: row.next_steps,
    submittedAt: row.submitted_at, feedback: row.feedback, feedbackAt: row.feedback_at,
  };
}
