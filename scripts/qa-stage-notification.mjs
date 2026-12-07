// Drive the real Supabase adapter against local HTTP fixtures, including a failed notification.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { createServer } from "vite";

const projectId = randomUUID();
const mentorId = randomUUID();
let allowReview = false;
const drafts = ["开题报告.pdf", "修订稿.pdf"].map(file_name => ({ id: randomUUID(), file_name }));
const history = [];
const notices = [];
let rejectSubmission = true;

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-stage-notification",
  define: {
    "import.meta.env.VITE_USE_MOCK": JSON.stringify("false"),
    "import.meta.env.VITE_SUPABASE_URL": "window.location.origin",
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("local-test-key"),
  },
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    if (!localStorage.getItem("ss_session")) localStorage.setItem("ss_session", JSON.stringify({
      role: "student", name: "测试学生", mode: "formal", status: "approved",
    }));
  });

  await page.route("**/rest/v1/**", async route => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    switch (name) {
      case "innovation_workflow":
        assert.equal(route.request().postDataJSON().operation, "detail");
        return route.fulfill({ json: { id: projectId, name: "本地验收项目", mentor_id: mentorId, can_submit: true, members: [], stages: [], tasks: [] } });
      case "project_stage_files":
        return route.fulfill({ json: drafts });
      case "project_stage_submissions": {
        if (route.request().method() !== "PATCH") return route.fulfill({ json: history });
        const params = new URL(route.request().url()).searchParams;
        assert.equal(params.get("id"), "eq." + history[0].id);
        assert.equal(params.get("status"), "eq.pending");
        const changes = route.request().postDataJSON();
        assert.deepEqual(changes, { status: "returned", review_feedback: "请补充图表" });
        return route.fulfill({ json: allowReview ? Object.assign(history[0], changes) : null });
      }
      case "submit_stage_materials": {
        if (rejectSubmission) return route.fulfill({ status: 400, json: { message: "材料提交失败" } });
        const args = route.request().postDataJSON();
        const fileIndex = drafts.findIndex(file => file.id === args.p_files[0]);
        assert.ok(fileIndex >= 0);
        const row = {
          id: args.p_id, project_id: args.p_project, stage_id: args.p_stage,
          status: "pending", version: history.length + 1, submitted_at: new Date().toISOString(),
          submitter_name: "测试学生", files: drafts.splice(fileIndex, 1),
        };
        history.unshift(row);
        return route.fulfill({ json: row });
      }
      default:
        throw new Error("Unexpected database request: " + name);
    }
  });
  await page.route("**/functions/v1/innovation-notify", async route => {
    notices.push(route.request().postDataJSON());
    if (notices.length === 1) return route.fulfill({ json: { ok: true, notified: 1 } });
    return route.fulfill({ status: 502, json: { error: "测试通知失败" } });
  });

  await page.goto(server.resolvedUrls.local[0] + "#/student/project/" + projectId + "?stage=opening");
  const panel = page.getByRole("region", { name: "阶段材料" });
  const submit = panel.getByRole("button", { name: "代表小组正式提交" });
  await panel.getByRole("checkbox", { name: "开题报告.pdf" }).check();
  await submit.click();
  await panel.getByRole("alert").filter({ hasText: "材料提交失败" }).waitFor();
  assert.deepEqual(notices, []);
  rejectSubmission = false;

  for (const version of [1, 2]) {
    if (version === 2) await panel.getByRole("checkbox", { name: "修订稿.pdf" }).check();
    const [notification] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/functions/v1/innovation-notify")),
      submit.click(),
    ]);
    assert.equal(notification.status(), version === 1 ? 200 : 502);
    await panel.getByText("第 " + version + " 版已提交，状态为待审。").waitFor();
    await panel.locator("summary").filter({ hasText: "第 " + version + " 版 · 待审" }).waitFor();
    assert.equal(notices.length, version);
    assert.deepEqual(notices[version - 1], {
      event: "submitted", projectId, stageId: "opening", submissionId: history[0].id,
    });
  }
  await page.evaluate(id => localStorage.setItem("ss_session", JSON.stringify({
    id, role: "mentor", name: "审核导师", mode: "formal", status: "approved",
  })), mentorId);
  await page.goto("about:blank");
  await page.goto(server.resolvedUrls.local[0] + "#/mentor/projects/" + projectId + "/opening?submission=" + history[0].id);
  const review = panel.getByRole("form", { name: "审核阶段材料" });
  await review.getByLabel("审核反馈").fill("请补充图表");
  await review.getByRole("button", { name: "退回补充" }).click();
  await panel.getByText("提交已更新或无审核权限，请刷新。").waitFor();
  assert.equal(notices.length, 2);
  allowReview = true;
  const [reviewNotice] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/functions/v1/innovation-notify")),
    review.getByRole("button", { name: "退回补充" }).click(),
  ]);
  assert.equal(reviewNotice.status(), 502);
  await panel.getByText("第 2 版已退回。").waitFor();
  assert.deepEqual(notices[2], { event: "reviewed", projectId, stageId: "opening", submissionId: history[0].id });
  console.log("PASS · 提交和审核成功后发送对应版本的通知，失败的写入不触发通知，通知失败保留提交和审核结果");
} finally {
  await browser?.close();
  await server.close();
}
