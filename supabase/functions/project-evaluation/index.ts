import { evaluateInnovationStage } from "../_shared/innovation-evaluation.mjs";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return json({ error: "仅支持 POST。" }, 405);
  const authorization = request.headers.get("authorization");
  if (!authorization) return json({ error: "请先登录。" }, 401);

  try {
    const { project_id, stage_id, revision } = await request.json();
    const result = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/innovation_workflow`, {
      method: "POST",
      headers: { ...headers, authorization, apikey: Deno.env.get("SUPABASE_ANON_KEY") || "" },
      body: JSON.stringify({ operation: "evaluation_context", payload: { project_id, stage_id, revision } }),
    });
    if (!result.ok) return json({ error: "无法读取此版本的审核材料，请刷新后重试。" }, result.status);
    const context = await result.json();
    const apiKey = Deno.env.get("XAI_API_KEY");
    const model = Deno.env.get("XAI_MODEL");
    if (!apiKey || !model) return json({ error: "服务端尚未配置 Grok。" }, 503);
    return json(await evaluateInnovationStage(context, { apiKey, model }));
  } catch {
    return json({ error: "Grok 评估暂时不可用，请稍后重试。" }, 502);
  }
});
