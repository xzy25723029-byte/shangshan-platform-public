import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { evaluateInnovationStage } from "../supabase/functions/_shared/innovation-evaluation.mjs";

const people = [
  ["u2", "zhangtao", "张涛", "mentor", "环境工程学院 · 教授", "avatar-2.png"],
  ["u1", "limingyuan", "李明远", "student", "环境工程 2022级", "avatar-user.png"],
  ["u3", "content-admin", "内容管理员", "admin", "平台运营", "avatar-5.png"],
  ["u4", "super-admin", "平台管理员", "super_admin", "平台运营", "avatar-6.png"],
];
const users = new Map(people.map(([id], index) => [id, `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`]));

export async function openInnovationDatabase(dataDir) {
  const db = await PGlite.create(dataDir);
  try {
    await db.exec(`
      create schema if not exists auth;
      do $$ begin create role anon; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      create table if not exists auth.users (id uuid primary key);
      create or replace function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      grant usage on schema auth, public to authenticated;
      create table if not exists public.local_innovation_migrations (name text primary key);
    `);
    const migrations = new URL("../supabase/migrations/", import.meta.url);
    for (const name of (await readdir(migrations)).filter((file) => file.endsWith(".sql")).sort()) {
      await db.transaction(async (tx) => {
        const applied = await tx.query("select 1 from public.local_innovation_migrations where name = $1", [name]);
        if (applied.rows.length) return;
        const sql = await readFile(new URL(name, migrations), "utf8");
        // Local Postgres includes gen_random_uuid() in core, unlike older installs using pgcrypto.
        await tx.exec(sql.replace(/^create extension if not exists "pgcrypto";\s*$/m, ""));
        await tx.query("insert into public.local_innovation_migrations values ($1)", [name]);
      });
    }
    await db.transaction(async (tx) => {
      for (const [localId, username, name, role, grade, avatar] of people) {
        const id = users.get(localId);
        await tx.query("insert into auth.users values ($1) on conflict do nothing", [id]);
        await tx.query(`insert into public.profiles (id, username, real_name, role, status, grade, avatar_url, mentor_id)
          values ($1, $2, $3, $4, 'approved', $5, $6, $7) on conflict (id) do nothing`,
        [id, username, name, role, grade, avatar, role === "student" ? users.get("u2") : null]);
      }
    });
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export async function executeInnovationOperation(db, localUser, operation, payload) {
  const actor = users.get(localUser);
  if (!actor) throw Object.assign(new Error("请先选择本地预览账号。"), { code: "42501" });
  return db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [actor]);
    const { rows } = await tx.query("select public.innovation_workflow($1, $2) as result", [operation, JSON.stringify(payload)]);
    return rows[0].result;
  });
}

async function readRequest(request) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 512 * 1024) throw new Error("请求内容过长。");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function localInnovationPlugin(env) {
  let opening;
  return {
    name: "local-innovation-postgres",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__innovation", async (request, response) => {
        const host = request.headers.host || "";
        const origin = request.headers.origin;
        const address = request.socket.remoteAddress;
        const loopback = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host)
          && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        if (!loopback || (origin && origin !== `http://${host}`)) {
          response.statusCode = 403;
          return response.end(JSON.stringify({ error: "此预览接口只接受本机请求。" }));
        }
        if (request.method !== "POST" || !request.headers["content-type"]?.startsWith("application/json")) {
          response.statusCode = 405;
          return response.end(JSON.stringify({ error: "请使用 JSON POST 请求。" }));
        }
        try {
          const { operation, payload } = await readRequest(request);
          opening ??= openInnovationDatabase(resolve(env.INNOVATION_DB_DIR || ".innovation-db.local")).catch((error) => {
            opening = undefined;
            server.config.logger.error(error.message);
            throw new Error("本地项目数据库启动失败。");
          });
          const db = await opening;
          const user = request.headers["x-local-innovation-user"];
          const data = operation === "evaluate"
            ? await evaluateInnovationStage(await executeInnovationOperation(db, user, "evaluation_context", payload),
              { apiKey: env.XAI_API_KEY, model: env.XAI_MODEL })
            : await executeInnovationOperation(db, user, operation, payload);
          response.end(JSON.stringify({ data }));
        } catch (error) {
          response.statusCode = error.code === "42501" ? 403 : 400;
          response.end(JSON.stringify({ error: error.message }));
        }
      });
      server.httpServer?.once("close", () => { if (opening) void opening.then((db) => db.close()).catch(() => {}); });
    },
  };
}
