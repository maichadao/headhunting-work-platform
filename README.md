# 简历智能筛选平台

输入一个岗位 JD 和一批简历，大模型针对 JD 在可选维度上打分并给出基于简历原文的理由，前端按权重实时排行。新简历上传后自动进榜。

## 运行

```bash
cd src
npm install
npm run dev
```

默认用本地后端（浏览器 IndexedDB + 模拟大模型），不需要任何账号。模拟大模型按关键词给确定性的假分数，只用来走通流程，不代表真实打分质量。

试用：新建岗位，粘贴 `demo/jd-financial-analyst.md`，保存 JD，再把 `demo/resumes/` 里的虚构简历（每人传一种格式）拖进上传区。本地后端的数据只在你自己的浏览器里；真人简历只在 WorkBuddy 联调、并通过权限验证之后才上传。

## 命令

都在 `src/` 下执行。

| 命令 | 作用 |
|---|---|
| `npm run dev` | 开发服务器（本地后端） |
| `npm test` | 单元与组件测试 |
| `npm run typecheck` | 类型检查 |
| `npm run e2e` | 端到端测试，用本机 Chrome；包含对生产构建产物的检查 |
| `npm run build` | 生产构建，读取 `src/.env.production`，默认是 WorkBuddy 后端 |

## 切到 WorkBuddy 后端

环境变量 `VITE_BACKEND` 决定后端：`local`（默认）或 `workbuddy`。

1. 在 WorkBuddy 里开通数据库、文件存储、登录和大模型，**关闭大模型匿名访问**。
2. 用 `src/adapters/workbuddy/schema.sql` 建表并配置权限。
3. 把 `publishableKey` 和 `oauthRelayBaseUrl` 填进 `src/adapters/workbuddy/config.ts`。
4. 往 `members` 表写入允许登录的邮箱。
5. 用 `VITE_BACKEND=workbuddy` 构建。`npm run build` 已经默认如此；开发服务器要显式设置：`VITE_BACKEND=workbuddy npm run dev`。

第 1 到 4 步由 WorkBuddy 完成，操作步骤和联调清单在 [`prompts/workbuddy-build.md`](prompts/workbuddy-build.md)：在 WorkBuddy 里打开本目录，把其中的提示词粘贴给它。代码还没有连过真实的 WorkBuddy 项目，联调结果以那份清单的汇报为准。

要得到不含 SDK 的本地构建：`VITE_BACKEND=local npm run build`。

## 文档

- 设计：[`docs/design/2026-12-09-resume-screening-design.md`](docs/design/2026-12-09-resume-screening-design.md)
- 实施计划：[`docs/plans/2026-12-09-resume-screening-plan.md`](docs/plans/2026-12-09-resume-screening-plan.md)
- 项目规则与目录约定：[`AGENTS.md`](AGENTS.md)
