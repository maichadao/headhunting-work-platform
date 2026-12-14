# AGENTS.md

猎头团队用的简历智能筛选平台：输入岗位 JD 和一批简历，大模型按可选维度打分，前端按权重实时排行。内部演示 Demo，最终通过 WorkBuddy 发布为网站应用。

设计文档：`docs/design/2026-12-09-resume-screening-design.md`。实施计划：`docs/plans/`。

## 目录约定

```
headhunting-work-platform/
├── AGENTS.md              # 给 WorkBuddy / 任何 AI 的项目规则
├── CLAUDE.md              # 一行：见 AGENTS.md
├── README.md              # 人看的：是什么、怎么跑
├── .gitignore
├── docs/
│   ├── design/            # 设计文档
│   ├── plans/             # 实施计划
│   ├── custom-backend.md  # 接到自己的云后端（人看的接入清单）
│   ├── screenshot.png     # README 主图（岗位设置、权重与排行榜）
│   └── screenshot-login.png # README 登录页
├── demo/                  # 虚构 JD 与简历（自动化测试和演示用）
├── scripts/               # 辅助脚本（如生成演示简历）
├── prompts/
│   └── scoring-prompt.md  # 运行时打分提示词（唯一来源）
├── src/                   # 应用代码（Vite 项目根，npm 命令都在这里执行）
│   ├── core/              # 纯逻辑：权重、排序、脱敏、提示词、校验、打分、队列
│   ├── adapters/          # types.ts 接口；local/ 本地实现；workbuddy/ SDK 实现
│   ├── components/  hooks/  tests/
└── cvs/                   # 真人简历（联调用，权限验证通过后才能上传），不进 Git
```

## 硬规则

- 只允许修改 `src/adapters/` 和 WorkBuddy 自身需要的配置文件（`src/vite.config.ts`、`src/.env.production`）；改 `src/core/` 前必须说明原因，等用户同意。
- 不得改动数据结构字段名；新增字段可以。
- 打分提示词只在 `prompts/scoring-prompt.md` 修改。
- 改完运行 `npm test`，全部通过才算完成。

## 命名与数据

- `src/core/` 里的字段一律 camelCase；数据库列用 snake_case，列名和租约的过滤写法只在 `src/adapters/workbuddy/mapping.ts` 里（`mapping.ts` 导出 `LEASE_COLUMNS`、`leaseToRow`、`leaseFreeFilter`，`storage.ts` 不再自己拼）。
- `src/core/` 不得 import `adapters/local`、`adapters/workbuddy`、SDK 或 React，只能 import `adapters/types.ts`。例外：`core/parse.ts` 可以 import pdfjs-dist 和 mammoth。

## 命令（在 `src/` 下执行）

| 命令 | 作用 |
|---|---|
| `npm run dev` | 本地开发服务器 |
| `npm test` | 单元与组件测试 |
| `npm run typecheck` | 类型检查 |
| `npm run e2e` | 端到端测试（本机 Chrome） |
| `npm run build` | 生产构建 |

## 后端切换

环境变量 `VITE_BACKEND` 有两个值：
- `local`（默认）：IndexedDB + 模拟大模型 + 免登录，用于开发和演示。
- `workbuddy`：基于 `@tencent-ai/workbuddy-cloud-sdk` 的云服务实现，需要登录和成员白名单。

`npm run build` 读取 `src/.env.production`，默认就是 `workbuddy`；`npm run dev` 不读它，默认 `local`。所以预览如果用开发服务器启动，要显式设 `VITE_BACKEND=workbuddy`，否则会静默回到免登录的模拟后端。本地用的生产构建：`VITE_BACKEND=local npm run build`（产物里不含 SDK）。

云服务的公开配置填在 `src/.env.local`（模板 `src/.env.example`，该文件不进 Git），`config.ts` 只读环境变量。`VITE_WB_ENDPOINT` 留空，跟随页面域名。表结构和权限要求见 `src/adapters/workbuddy/schema.sql`。接入与联调步骤见 `docs/custom-backend.md`。

## 数据安全

- 这个应用处理的是真人简历（含手机号、邮箱），正式使用时也是真人简历，只是数量不同。真人简历不脱敏。
- `cvs/` 是真人简历，**永远不进 Git**：不提交，不进 `docs/`、`demo/`、测试夹具，不写进代码、注释和任何会被提交的文件，不留在临时日志里。向用户汇报时可以照实写候选人姓名、分数、理由和引用，这是应用的正常输出，用户要靠它判断打分质量；不允许的是让内容离开这个系统（进 Git、复制到别处、发到平台大模型之外的服务）。
- 自动化测试（`npm test`、`npm run e2e`）只用 `demo/` 里的虚构简历，因为它们是公开提交的内容。
- 真人简历只能用在联调里，而且**必须先通过权限验证**：用匿名、非成员、成员三种身份直接读写数据库和文件存储，确认非成员读不到任何数据（步骤见 `docs/custom-backend.md` 的「权限必须自测」一节）。验证没通过之前，只能用 `demo/` 里的虚构简历。
- 预览与正式环境共用云数据。联调传的真人简历会一直留在云上，所以联调结束必须清理测试数据（岗位、候选人、`shared/` 下的简历文件），清理前先列清单，等用户确认。
- 大模型必须关闭匿名访问，否则未登录访客的调用会扣账号积分。简历全文会发给平台大模型，这是打分本身的要求。
