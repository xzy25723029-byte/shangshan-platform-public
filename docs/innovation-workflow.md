# 大创项目与中期检查接口约定草案

供接口约定会确认。中期材料、截止日期、审核导师和完成标准由指导老师确认后，项目管理人员才在课题详情发布。仓库没有填写默认要求。

## 三、接口与权限

前端调用 `innovation_workflow(operation, payload)`。本地预览在同一份 PostgreSQL 迁移上运行，正式模式使用 Supabase 会话。日期使用 `YYYY-MM-DD`，按北京时间自然日判断是否已过截止日。

| 表 | 用途 |
|---|---|
| `projects` | 课题名称、类型、领域、摘要、负责人、指导导师、立项日期。状态为 `active` 或 `archived`。 |
| `project_members` | 课题的学生成员。同一学生在同一课题只出现一次。 |
| `project_stages` | 普通里程碑和中期检查。每个课题最多有一条中期配置。 |
| `project_stage_submissions` | 课题中期材料、提交时间和导师的审核结果。审核退回后可以补交。 |
| `project_tasks` | 看板任务，包括关联阶段、负责人、截止日期和任务状态。 |
| `project_progress` | 原有学生进展汇报与指导导师反馈。 |

中期配置字段为 `materials`、`due_date`、`reviewer_id`、`completion_rule`、`criteria`、`published_at` 和 `revision`。材料按名称逐项提交，每项可填文字或链接。收到材料后固定本课题的要求版本。截止日只用于提醒，过期仍可提交。看板任务可以关联已发布的阶段。

| 范围 | 状态 |
|---|---|
| 里程碑 | `planned` 待开始、`in_progress` 进行中、`completed` 已完成 |
| 中期检查 | `draft` 草稿、`planned` 待提交、`awaiting_review` 待审核、`needs_revision` 请再想想、`completed` 已完成 |
| 看板任务 | `todo` 待开始、`in_progress` 进行中、`done` 已完成 |
| 导师审核 | `approved` 通过、`needs_revision` 请再想想 |

- `list`、`detail` 按项目权限读取数据库。学生可查看自己参与的课题，导师可查看自己指导或受邀审核的课题，管理员可查看全部课题。
- `create`、`assign` 在同一事务中写入课题、学生负责人、学生成员和指导导师。管理员可分配已审核的学生与导师。导师可给自己创建课题，并从所指导的学生或本课题已有成员中分配。
- `save_milestone`、`save_midterm`、`save_task` 由指导导师或管理员调用。任务负责人也可通过 `task_status` 更新自己的任务。
- `submit_stage` 校验已发布版本及材料是否齐全。`on_submission` 在材料交齐时完成，`on_approval` 仍需指定导师通过。退回后状态变为 `needs_revision`。
- `review_stage` 校验审核人身份和提交时间。`evaluation_context` 向同一个审核人提供该版本要求及提交文本。Grok 评估只生成建议，数据库状态由上述提交与审核规则决定。

## 本地预览

安装依赖后启动 Vite，使用 `http://127.0.0.1:4173/`。默认测试模式可沿用登录页上的四个预览身份，大创项目从本机 PostgreSQL 读取，数据库文件保存在被 Git 忽略的 `.innovation-db.local`，初次运行只有测试身份，项目由页面创建。

正式模式使用 `VITE_USE_MOCK=false`，需要按序执行全部 Supabase 迁移。Grok 可用服务端的 `XAI_API_KEY` 和 `XAI_MODEL` 启用。本地使用 `.env.local`，Supabase 使用 Edge Function secrets 和 `project-evaluation` 函数。评估采用 [xAI Responses API](https://docs.x.ai/developers/rest-api-reference/inference/responses)。只有指定审核人在页面发起评估时才发送文本。

## 接口会待确认

1. 老师确认材料清单、截止日期、审核人和完成标准，并明确补交的处理方式。
2. 产品与开发确认上表字段和状态值，确认各角色能查、能编辑和能审核的范围。
3. 技术验收依次演示创建课题、分配成员、发布阶段、学生提交、导师审核、任务状态持久化与 Grok 建议。
