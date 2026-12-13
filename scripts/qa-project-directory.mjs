// 用独立浏览器的 localStorage 和 IndexedDB 串联账号审核、导师建组和学生入组。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-project-directory",
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>大创名单测试</title>" });
    return route.continue();
  });
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const mock = await import("/src/api/mock.js");
    const { demoWorkflow } = await import("/src/features/projects/demo.js");
    const admin = mock.demoAccounts.find(user => user.role === "super_admin");
    const call = (user, op, args = {}) => demoWorkflow(user, op, args);
    async function expectDenied(request, reason) {
      try {
        await request;
      } catch (error) {
        if (error.message.includes(reason)) return;
        throw error;
      }
      throw new Error("未通过审核的账号不应获得大创权限");
    }
    const register = (name, id, accountType) => mock.registerByEmail({
      name, email: id + "@example.invalid", password: "local-only-" + id, accountType,
    });
    const teacher = await register("新导师", "teacher", "mentor");
    const student = await register("新学生", "student", "student");
    const waiting = await register("待审学生", "waiting", "student");
    const rejected = await register("被拒学生", "rejected", "student");
    localStorage.setItem("ss_session", JSON.stringify(admin));
    const before = (await call(admin, "directory")).people;
    await expectDenied(call(teacher, "directory"), "审核通过");
    await mock.reviewUser(teacher.id, "approve");
    await mock.reviewUser(student.id, "approve");
    await mock.reviewUser(rejected.id, "reject");
    const mentor = mock.restoreFormalUser(teacher.id);
    const learner = mock.restoreFormalUser(student.id);
    const people = (await call(mentor, "directory")).people;
    const search = await call(mentor, "search_students", { query: "学生" });
    const { id } = await call(mentor, "create", { id: "new-project", name: "测试课题", mentor_id: mentor.id });
    for (const user of [waiting, rejected]) {
      await expectDenied(call(user, "list"), "审核通过");
      await expectDenied(call(mentor, "invite", { project_id: id, student_ids: [user.id] }), "名单");
    }
    await call(mentor, "invite", { project_id: id, student_ids: [learner.id] });
    const [invite] = await call(learner, "my_invitations");
    await call(learner, "respond_invite", { project_id: id, id: invite.id, accept: true });
    await call(mentor, "assign", { project_id: id, owner_id: learner.id, mentor_id: mentor.id });
    await call(mentor, "save_task", { project_id: id, id: "task", name: "整理材料", assignee_id: learner.id, status: "todo" });
    const project = await call(learner, "detail", { project_id: id });
    return {
      previousNames: before.map(user => user.name),
      visibleNames: people.map(user => user.name),
      matches: search.map(user => user.name),
      records: JSON.stringify([people, search, project]),
      project: [project.mentor_name, project.owner_name, project.is_owner, project.tasks[0].assignee_name],
    };
  });
  assert.ok(result.previousNames.includes("张涛") && result.previousNames.includes("李明远"));
  assert.deepEqual(result.visibleNames, [...result.previousNames, "新导师", "新学生"]);
  assert.deepEqual(result.matches, ["新学生"]);
  assert.doesNotMatch(result.records, /@example\.invalid|local-only-|"(password|email)"|待审学生|被拒学生/);
  assert.deepEqual(result.project, ["新导师", "新学生", true, "新学生"]);
  console.log("PASS · 大创名单随账号审核更新，排除待审、拒绝和私密字段，师生建组邀请、分配与任务正常");
} finally {
  await browser?.close();
  await server.close();
}
