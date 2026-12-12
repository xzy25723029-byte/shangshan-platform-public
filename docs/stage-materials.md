# B 组阶段材料与 D 组待审接口

阶段材料位于课题标题下方。指导导师确认进入开题（`opening`）、中期检查（`midterm`）或结题（`final`）后，学生可上传当前阶段的文件。上传完成的草稿对项目组员共享。任一获准的组员可勾选材料并代表小组正式提交。学生可选填提交说明，说明、附件、提交人和时间随同一版本保存。每个项目的每个阶段独立从第 1 版计数。

## 正式环境接入

沿用团队 Supabase、最新的 `storage-signed` 和 `innovation-assess` 函数及其私有桶 `shangshan-files`。按[大创联调手册](./大创联调手册.md)第 7、8 节配置企业微信、部署 `wecom-binding` 与 `innovation-notify` 并应用迁移至 `0015_wecom_binding.sql`。未配置云端时，默认演示模式在 IndexedDB 中保存原始文件和版本，仅同一浏览器可见。

上传签名、传输文件、登记草稿、正式提交是独立步骤。签名时校验项目成员与当前阶段。登记草稿及正式提交时再次校验当前阶段。正式提交再次核实全部文件，按项目和阶段在同一事务中分配版本、绑定文件、生成待审记录。相同提交 ID 和同一组文件可安全重试。正式提交成功后，前端使用数据库返回的提交编号调用 `innovation-notify`，由服务端向该阶段的审核导师发送企业微信提醒。通知独立于提交结果，学生可立即查看待审版本。

## 待审列表与历史下载

| D 组需要的数据 | 入口 |
| --- | --- |
| 当前导师待审材料 | 调用 `src/features/stage-materials/api.js` 的 `listPendingStageSubmissions(user)`，或以导师登录会话查询 `project_stage_pending_review`。每个项目、阶段仅列最新且为 `pending` 的版本。 |
| 提交记录 | `id` 为提交编号，同时提供 `project_id`、`stage_id`、`version`、`submitted_by`、`submitter_name`、`submitted_at`、`status`。 |
| 某一版的附件 | 对 `project_stage_files` 按 `submission_id` 查询。返回的每个文件包含 `id`、`file_name`、`file_path`。也可调用 `getStageMaterials(projectId, stageId, user)` 获取含附件的 `history`。 |
| 下载 | 点击下载时调用 `downloadStageFile(file, user)`。正式环境按当前会话检查读取权限，再生成 60 秒的签名下载地址。数据库只保存对象路径。 |
| 导师待审与通知落点 | 进入导师端「大创管理」的「待审阶段材料」，或打开 `/#/mentor/projects/{projectId}/{stageId}?submission={submissionId}`，可查看附件并审核对应版本。 |
| 学生通知落点 | `/#/student/project/{projectId}?stage={stageId}&submission={submissionId}` 可选中阶段并展开该次提交。 |

开题、中期和结题均由项目指导导师审核。学生通过「阶段材料」勾选附件，为每项已发布的中期要求选择对应文件。最新正式版本审核通过后，指导导师可确认进入下一阶段。退回时填写补充意见，重交后新版本重新待审。每版的清单、附件和反馈均可查阅。

## 本地验收

通过「头像 → 企业微信提醒」或课题标题右侧的同名按钮，在同一浏览器中分别为演示学生和导师绑定预填账号。点击「获取验证码」和「填入验证码」，再点「绑定并开启提醒」。切换账号后重新打开设置可查阅该账号最近五条模拟消息，点击「查看材料」可打开对应版本。演示不会连接真实企业微信。

演示模式运行 `npm run dev`，再运行 `node scripts/qa-stage-materials.mjs`。可用 `BASE_URL` 指向开发服务器，并用 `CHROMIUM_PATH` 指定本机 Chromium。

运行 `node scripts/qa-stage-notification.mjs` 可验证正式模式的通知流程。脚本启动临时本地站点，模拟提交失败、通知成功和通知失败，检查请求内容与页面上的待审版本。

运行 `node scripts/qa-wecom-functions.mjs` 可在本机用模拟接口验证两个函数的收件人筛选、验证码、异常投递和通知去重。

对静态演示运行 `npm run build` 和 `node scripts/qa-innovation-integration.mjs`。脚本验证历史数据升级、课题建档、分配、看板、师生绑定、提醒暂停和退回重交。测试数据库迁移至 0015 后，分别运行 `psql -X -v ON_ERROR_STOP=1 -f scripts/test-innovation-management.sql` 和 `psql -X -v ON_ERROR_STOP=1 -f scripts/test-wecom-binding.sql`，验证数据库权限、版本规则、阶段推进约束及绑定状态。
