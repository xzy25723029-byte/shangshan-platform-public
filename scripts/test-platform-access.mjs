// 运行实际 Edge 函数的请求处理逻辑，Auth 与数据库适配器在内存中替换，不连接任何站点。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { transform } from "esbuild";

const path = "supabase/functions/platform-access/index.ts";
const { code } = await transform(await readFile(path, "utf8"), { loader: "ts", format: "cjs" });
const owner = randomUUID();
const mentor = randomUUID();
const email = "owner@example.invalid";
const token = randomUUID();
const now = Math.floor(Date.now() / 1000);
let amr = [{ method: "password", timestamp: now }];
const actor = { id: owner, email, email_confirmed_at: new Date().toISOString() };
const auth = {
  getClaims: async value => value !== token ? { error: {} } : { data: {
    claims: { sub: owner, aud: "authenticated", role: "authenticated", email, amr },
  } },
  getUser: async value => {
    assert.equal(value, token);
    return { data: { user: actor } };
  },
};
let handler;
let rpcError;
const calls = [];
const db = { rpc: async (name, args) => {
  calls.push({ name, ...args });
  return { error: rpcError };
} };
runInNewContext(code, {
  Response,
  Deno: { env: { get: key => key }, serve: fn => { handler = fn; } },
  require: source => {
    assert.equal(source, "https://esm.sh/@supabase/supabase-js@2");
    return { createClient: (_, key) => key === "SUPABASE_ANON_KEY" ? { auth } : db };
  },
});
const request = (body, session = token) => handler(new Request("http://localhost/platform-access", {
  method: "POST", headers: { Authorization: "Bearer " + session }, body: JSON.stringify(body),
}));
const grant = { action: "manager", mentorId: mentor, enabled: true };
assert.equal((await request(grant, "invalid")).status, 401);
for (const value of [undefined, [], [{ method: "otp", timestamp: now }], [{ method: "password", timestamp: now - 180 }]]) {
  amr = value;
  assert.equal((await request(grant)).status, 403);
}
amr = [{ method: "password", timestamp: now }];
actor.id = mentor;
assert.equal((await request(grant)).status, 403);
actor.id = owner;
for (const body of [{ ...grant, enabled: "yes" }, { ...grant, mentorId: owner }, { ...grant, action: "bootstrap" }]) {
  assert.equal((await request(body)).status, 400);
}
assert.equal(calls.length, 0);
assert.equal((await request({ ...grant, p_actor_id: mentor })).status, 200);
assert.deepEqual(calls.pop(), { name: "set_platform_manager", p_actor_id: owner, p_mentor_id: mentor, p_enabled: true });
assert.equal((await request({ ...grant, enabled: false })).status, 200);
assert.equal(calls.pop().p_enabled, false);
assert.equal((await request({ action: "transfer", mentorId: mentor, email: "Next@Example.invalid" })).status, 200);
assert.deepEqual(calls.pop(), { name: "transfer_platform_owner", p_actor_id: owner, p_mentor_id: mentor, p_email: "next@example.invalid" });
rpcError = { code: "42501", message: "private database error" };
const denied = await request(grant);
assert.equal(denied.status, 403);
assert.doesNotMatch(await denied.text(), /private database error/);
console.log("PASS · 权限函数核验本人身份、近期密码认证、授权、撤权、交接和数据库拒绝响应");
