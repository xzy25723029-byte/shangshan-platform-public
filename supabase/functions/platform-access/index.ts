// 浏览器刚通过密码复核的登录会话是唯一身份来源。初始化入口仅在受信后台提供。
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};
const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers });
const url = Deno.env.get("SUPABASE_URL")!;
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const auth = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, options).auth;
const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, options);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply(405, { error: "请求方式不正确。" });
  const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply(401, { error: "请重新登录。" });
  try {
    const { data, error } = await auth.getClaims(token);
    const claims = data?.claims;
    if (error || !claims?.sub || claims.role !== "authenticated" || claims.aud !== "authenticated") {
      return reply(401, { error: "登录已失效，请重新登录。" });
    }
    const now = Math.floor(Date.now() / 1000);
    const recent = claims.amr?.some(item =>
      item.method === "password" && item.timestamp <= now + 10 && item.timestamp >= now - 120);
    if (!recent) return reply(403, { error: "请再次验证当前密码。" });
    const { data: { user }, error: authError } = await auth.getUser(token);
    if (authError || user?.id !== claims.sub || !user.email_confirmed_at || user.email !== claims.email) {
      return reply(403, { error: "请先完成负责人邮箱验证，再重新登录。" });
    }
    const body = await req.json().catch(() => null);
    if (!body || typeof body.mentorId !== "string" || !uuid.test(body.mentorId) || body.mentorId === user.id) {
      return reply(400, { error: "请指定另一位已审核通过的导师。" });
    }
    const ids = { p_actor_id: user.id, p_mentor_id: body.mentorId };
    let result;
    if (body.action === "manager" && typeof body.enabled === "boolean") {
      result = await db.rpc("set_platform_manager", { ...ids, p_enabled: body.enabled });
    } else if (body.action === "transfer" && typeof body.email === "string" && body.email.length <= 254) {
      result = await db.rpc("transfer_platform_owner", { ...ids, p_email: body.email.trim().toLowerCase() });
    } else {
      return reply(400, { error: "操作无效，请核对申请信息。" });
    }
    if (result.error) {
      if (result.error.code === "42501") return reply(403, { error: "仅当前平台负责人可操作，请刷新核实权限。" });
      if (result.error.code === "22023") return reply(400, { error: result.error.message });
      return reply(409, { error: "未能变更权限，请刷新后核对账号状态。" });
    }
    return reply(200, { ok: true });
  } catch {
    return reply(500, { error: "暂时无法确认变更，请刷新权限记录后核实。" });
  }
});
