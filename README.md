# 上善若水 · 本科生科研素养实训平台（第一期）

基于 Vue 3 + Vite + Pinia + Element Plus 的正式工程，UI 以已交付的 HTML 原型为视觉源（现代水科技：白底 / 冰蓝 / 青绿 / 浅灰蓝，无黑色界面、无水墨山水化）。数据层默认 **Mock 先行**，接入 Supabase 后一键切换（UI 不动）。

## 快速开始

```bash
npm install
npm run dev        # http://127.0.0.1:4173
```

生产构建与预览：

```bash
npm run build
npm run preview
```

### 演示账号（登录页点击即入）

Windows 用户可双击项目根目录的「打开演示账号.cmd」。它会启动本地服务并打开[演示登录页](http://127.0.0.1:4173/#/login)。电脑重启后可再次双击。已登录时，点右上角头像菜单里的「退出登录」即可重新选角色。

| 角色 | 账号 | 说明 |
|---|---|---|
| 学生 | 李明远 | 初心堂 / 学习地图 / 大创 / 毕设 / 原话墙 |
| 导师 | 张涛 | 审核选择自己的学生，管理指导课题与教学资源 |
| 导师 | 王晓林 | 新的本地演示环境中拥有初始管理权限。首位负责人设置完毕后恢复普通导师身份。 |

### 测试大创账号注册

1. 打开[注册与登录](http://localhost:4173/#/login?mode=register)，学生需选择指导导师。导师无需选择。请使用测试邮箱和密码，本地不发送邮件。
2. 退出该账号，在同一浏览器、同一站点切换到「测试模式」。选择对应导师，打开[注册审核](http://localhost:4173/#/mentor/registrations)。侧边栏显示待审数量，核实身份后点击「通过」或「拒绝」。
3. 导师申请由平台负责人或有管理权限的导师审核。没有指定导师的旧学生申请可在[系统管理](http://localhost:4173/#/mentor/system)中分配导师，分配后仍需审核。
4. 退出演示账号，选择「注册与登录」中的「邮箱登录」。通过审核的导师可以在「大创管理」建组，学生可在「大创中心」接受邀请。

调整学生的指导关系不会更换现有项目的指导导师，也不会改变已提交材料的审核结果。平台管理权限不提供跨项目审批权。

本地数据保存在浏览器，`localhost` 和 `127.0.0.1` 的记录互相独立。线上邮箱确认遵循对应 Supabase 项目的配置，详见[后端接入说明](docs/backend-integration.md)。

### 平台负责人

- 本地演示可由王晓林在「系统管理」中设置首位负责人。仅首次出现，必须使用本地已注册的邮箱。原学生账号将转为导师，保留账号 ID、密码和历史数据。完成后请用[邮箱登录](http://localhost:4173/#/login?mode=login)。
- 只有负责人可以授予或撤销其他已审核导师的管理权限、修改负责人的登录邮箱、移交负责人。操作需复核当前密码，最近 50 条变更可在「权限记录」查看。
- 本人换邮箱使用「更改登录邮箱」。交给他人时先让接任人注册导师账号并完成审核，再使用「移交负责人」。原负责人恢复普通导师身份，双方各用自己的密码。
- 本地测试使用浏览器存储，清除该站点的数据会同时移除本地负责人配置。正式站点使用[独立的后台初始化流程](docs/backend-integration.md#首次指定负责人)，不会从浏览器复制账户。

## 第一期范围（v3 开发方案）

- **壳层与权限**：学生端和导师工作台、顶部搜索、AIMentorDock（水滴意象）
- **初心堂 12 项全部**：三重内核、领航理念总纲（P0，四条理念→功能对照）、入营第一课、能量流物质流（先作答再看另一种看法）、战略方法论（衔接原话墙）、治学军规签署、思想札记（通过/请再想想）、初心档案、科学家精神馆（四类同权重）、啃硬骨头（四种结局平权）、认知侧写（六轴，自己 vs 自己）、水问（苏格拉底反问）
- **学习地图**：水流路径，无阶梯关卡；远方标「尚未开启」
- **第1层**：11 个模块列表 + 统一模块详情模板（科技论文绘图为完整示例）
- **大创中心**：课题列表/详情（摘要、成员、里程碑、待办、看板、资料、导师建议、复盘、AI 助手）
- **毕业设计**：一级导航，8 个阶段页骨架 + 共用 MilestoneTimeline + 「关联为第3层交付物」（不重复提交）
- **产业调研·原话墙**、**师兄师姐**、**成员名录**（标签只展示来源）
- **导师端**：本周状态、批阅工作台、认知侧写查看（标注「不构成评价」）、技能包授权（手动授予+来源记录）
- 导师工作台还提供学生管理、注册审核、教学资源管理和企业微信提醒。系统管理仅对有平台管理权限的导师开放。

其余导航项渲染「尚未开启」占位页（符合红线：允许尚未开启的远方模块）。

## 目录结构

```
src/
├── api/          # 适配层：mock 实现 / supabase 待接实现（VITE_USE_MOCK 切换）
├── data/         # 内容数据（第0-3层模块、人物、原话墙、大创、毕设…）
├── layouts/      # AppShell / SidebarNav / TopbarSearch / AIMentorDock
├── components/   # 全站复用组件（ModuleDetailTemplate、MilestoneTimeline、RadarProfile…）
├── pages/        # student / mentor / admin / auth
├── router/       # hash 路由 + 角色守卫
├── stores/       # auth / app
└── styles/       # 设计令牌 + 原型样式移植 + Element Plus 主题重写
supabase/
├── migrations/   # 31 张表 DDL + RLS + 种子数据
└── functions/    # ai-mentor（LLM 代理）/ storage-signed（预签名上传）
scripts/qa-smoke.mjs   # 88 项 QA 冒烟测试（Playwright）
docs/backend-integration.md  # 接口分界与接入步骤
```

## 设计红线（v3 §3）

- 不游戏化：无徽章/积分/排名/星级/关卡/锁头/签到
- 失败与成功视觉平权：只用「通过 / 请再想想」，低饱和暖色，同尺寸同权重
- 系统不淘汰人：预警只提醒、不催促、不自动处置
- 能力标签不可自封：界面无自添入口，数据库 RLS 拒绝学生写入标签来源
- 措辞：尚未开启 / 已走过 / 另一种看法是 / 请再想想 / 帮我检查

## QA（自动检查体系，替代人力逐页检查）

```bash
# Windows：双击 run-check.bat 即可（自动定位项目目录并启动 dev server）
# 或命令行（须在项目目录内）：
npm run full-check   # 一键全检：lint + build + qa + matrix + audit
npm run lint         # ESLint 语法/规范（eslint-plugin-vue）
npm run qa           # 功能断言（师生登录/核心交互/红线词/溢出/控制台）
npm run matrix       # 全角色矩阵：4 角色登录 × 每页 × 每按钮逐一验证（142 项）
npm run audit        # 使用体验审计：死按钮/遮挡/裁切/坏图/坏链（43 路由）
```

- 检查报告：`qa/matrix-report.md`、`qa/audit/ISSUES.md`
- 体系设计与 AI 代理（Playwright MCP / Anthropic webapp-testing）连用指南：`docs/auto-checking.md`

## 接入 Supabase / 部署 EdgeOne Pages

见 `docs/backend-integration.md`。部署：推送到 Git 仓库后，腾讯云 EdgeOne Pages 关联仓库自动构建（`npm run build`，输出 `dist/`），纯静态托管，无常驻后端进程。

### 云端部署（腾讯云 EdgeOne Pages）

**方式一 · 一键部署按钮**（推荐，已配置 `edgeone.json`，构建配置自动读取）：

[![使用 EdgeOne 部署](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://edgeone.ai/pages/new?repository-url=https%3A%2F%2Fgithub.com%2FAaron927-dev%2Fshangshan-platform)

点击上方按钮 → 登录腾讯云 → 授权连接 GitHub（选择 `Aaron927-dev` 账号）→ 确认仓库与分支 `main` → 开始部署。构建配置已由仓库根目录 `edgeone.json` 提供：

```json
{
  "name": "shangshan-platform",
  "installCommand": "npm install",
  "buildCommand": "npm run build",
  "outputDirectory": "./dist",
  "nodeVersion": "22.11.0"
}
```

**方式二 · 控制台手动创建**：腾讯云控制台 → EdgeOne → Pages 服务 → 创建项目 → 关联 GitHub 仓库 `shangshan-platform` → 分支 `main` → 构建设置按 `edgeone.json` 填写（构建命令 `npm run build`，输出目录 `dist`）→ 开始部署。

部署完成后获得公网网址（`https://<项目名>.edgeone.app`），之后每次推送 `main` 自动重新构建。

