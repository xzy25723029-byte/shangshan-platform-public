# 后端接入说明（Supabase + Edge Function）

## 大创账号与审核

学生和导师用邮箱和密码注册，档案初始状态为待审核。学生必选已通过审核的指导导师。普通导师只审核选择自己的学生，有平台管理权限的导师可审核全平台的学生和导师，并在「系统管理」调整学生指导关系。课题组邀请与账号注册相互独立。

本地模拟注册不发邮件。云端若启用邮箱确认，用户须按提示确认后登录，导师仍需审核。若未启用邮箱确认，注册后直接显示等待审核页。请独立核实申请人的身份，不能仅凭自填邮箱认定是本人。

## 一、逻辑分界：直接接口 vs Edge Function

| 逻辑 | 走哪里 | 原因 |
|---|---|---|
| 登录 / 注册 / 会话 | Supabase Auth（直接接口） | 标准能力，anon key 即可 |
| 个人记录读写（札记、啃硬骨头、初心档案、认知侧写、调研记录） | Supabase 直接接口 | RLS 保护，学生只见自己的行 |
| 提交与批阅（submissions / reviews / 技能包授权记录） | Supabase 直接接口 | RLS 限制导师只能批阅所指导学生的内容 |
| 内容读取（人物库、视频、模块、原话墙已发布） | Supabase 直接接口 | RLS 只读策略 |
| 教学资源（人物、视频、模块） | 当前前端沿用本地示例数据，数据库已设写入策略 | 仅审核通过的导师可写入教学资源 |
| **AI 对话代理（水问）** | **Edge Function `ai-mentor`** | LLM 密钥只放函数环境变量 |
| **文件上传** | **Edge Function `storage-signed`** | 签发预签名 URL，service role 只在函数内 |
| 账号建档与审核 | 数据库迁移 `0016_account_type_signup.sql` 和 `0017_mentor_workspace.sql` | 注册触发器创建待审档案，RLS 限制审核与访问权限 |
| **管理员批量操作 / 审计写入** | **Edge Function**（预留） | service role + audit_logs 无普通用户写入策略 |

## 二、接入步骤

1. 确认目标为大创项目，按[大创联调手册](大创联调手册.md)执行本仓库缺少的迁移至 0017。已有站点需同时停用旧版 `validate-invite` 注册函数，或用仓库内返回 410 的版本替换。不要重新执行已应用的迁移。
2. **复制 `.env.example` 为 `.env`**，填写：
   ```env
   VITE_USE_MOCK=false
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon key>
   ```
3. **部署 Edge Function**：
   ```bash
   supabase link --project-ref <project-ref>
   supabase secrets set AI_MENTOR_API_KEY=<平台 LLM 密钥>
   supabase functions deploy ai-mentor
   supabase functions deploy storage-signed
   ```
4. **创建 Storage bucket**：`shangshan-files`（private）。
5. **本地运行**：`npm run dev`（此时页面数据走 `src/api/supabase.js`，按 `src/api/mock.js` 的函数签名逐个对接真实查询）。
6. 新库需通过受信任的后台核实首位导师身份，将其 `profiles` 档案设为 `role=mentor`、`status=approved`、`can_manage_platform=true`。升级时原平台管理员获得该权限，原内容管理员变为普通导师。用户注册时无法自行授予管理权限。
7. 用 `node scripts/test-formal.mjs` 验证隔离的云端接口模拟，用 `node scripts/test-review.mjs` 和 `node scripts/qa-project-directory.mjs` 验证本地审核和课题成员目录。数据库回归文件 `scripts/test-account-signup.sql` 只在临时测试库执行。

## 三、权限模型速查（RLS 已实现）

| 数据 | 学生 | 导师 | 有平台管理权限的导师 |
|---|---|---|---|
| 注册申请 | 查看本人状态 | 审核自己指导的学生 | 审核全平台学生和导师 |
| 指导关系 | 注册时选择 | 查看本人指导的学生 | 为待审或已通过的学生分配、调整导师 |
| 教学资源 | 读取 | 读写 | 读写 |
| 阶段材料 | 组员提交 | 仅能审核自己指导的项目 | 同样仅能审核自己指导的项目 |

注册页调用 `list_registration_mentors()` 获取已通过的导师 ID 与姓名。学生注册在 Auth metadata 中提交 `mentor_id`。管理员通过 `assign_student_mentor(p_student_id, p_mentor_id)` 调整个人指导关系，变更写入审计记录，既有项目的指导导师保持不变。

## 四、红线在数据层的落点

- **平权**：`reviews.verdict` 只有 `ok / warm` 两个枚举值（通过 / 请再想想），无「未通过」；
  `hard_bone_records.outcome` 四种结局平权存储。
- **不淘汰人**：预警只提醒（前端展示），无自动处置逻辑；无强制倒计时字段。
- **不游戏化**：数据库无积分/徽章/等级/排行相关字段。
- **AI 密钥**：`ai-mentor` 函数环境变量持有平台密钥；学生 Key 只存浏览器 localStorage，不进任何表。
