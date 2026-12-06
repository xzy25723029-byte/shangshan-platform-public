# B 组阶段材料与 D 组待审接口

学生在大创课题详情中选择开题（`opening`）、中期检查（`midterm`）或结题（`final`），上传一个或多个文件。上传完成的草稿对项目组员共享。任一获准的组员可勾选材料并代表小组正式提交。提交人的姓名和时间随版本保存。每个项目的每个阶段独立从第 1 版计数。

## 正式环境接入

沿用团队 Supabase、已部署的 `storage-signed` 函数及其私有桶 `shangshan-files`。在已有 0001–0005 的数据库应用 `supabase/migrations/0006_stage_materials.sql` 后，按现有项目配置启用正式模式。未配置云端时，默认演示模式在 IndexedDB 中保存原始文件和版本，仅同一浏览器可见。

上传签名、传输文件、登记草稿、正式提交是独立步骤。签名函数沿用原行为；B 组只在能核实存储对象后登记草稿。正式提交再次核实全部文件，按项目和阶段在同一事务中分配版本、绑定文件、生成待审记录。相同提交 ID 和同一组文件可安全重试。正式提交成功后，前端使用数据库返回的提交编号调用 `innovation-notify`，由服务端向项目导师发送企业微信提醒。通知独立于提交结果，学生可立即查看待审版本。

## 待审列表与历史下载

| D 组需要的数据 | 入口 |
| --- | --- |
| 当前导师待审材料 | 调用 `src/features/stage-materials/api.js` 的 `listPendingStageSubmissions(user)`，或以导师登录会话查询 `project_stage_pending_review`。每个项目、阶段仅列最新且为 `pending` 的版本。 |
| 提交记录 | `id` 为提交编号，同时提供 `project_id`、`stage_id`、`version`、`submitted_by`、`submitter_name`、`submitted_at`、`status`。 |
| 某一版的附件 | 对 `project_stage_files` 按 `submission_id` 查询。返回的每个文件包含 `id`、`file_name`、`file_path`。也可调用 `getStageMaterials(projectId, stageId, user)` 获取含附件的 `history`。 |
| 下载 | 点击下载时调用 `downloadStageFile(file, user)`。正式环境按当前会话检查读取权限，再生成 60 秒的签名下载地址。数据库只保存对象路径。 |
| 学生通知落点 | `/#/student/project/{projectId}?stage={stageId}&submission={submissionId}` 可选中阶段并展开该次提交。 |

导师身份按项目的 `projects.mentor_id` 校验。D 组在自己的审核页面消费待审接口，审核决定和反馈由 D 组对接。学生在课题详情的「阶段材料」中选择「中期检查」并提交材料。

## 本地验收

演示模式运行 `npm run dev`，再运行 `node scripts/qa-stage-materials.mjs`。可用 `BASE_URL` 指向开发服务器，并用 `CHROMIUM_PATH` 指定本机 Chromium。

运行 `node scripts/qa-stage-notification.mjs` 可验证正式模式的通知流程。脚本启动临时本地站点，模拟提交失败、通知成功和通知失败，检查请求内容与页面上的待审版本。
