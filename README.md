# 简历筛选 · Resume Screening

> 给一个小团队（比如 3–5 人的猎头组）用的简历筛选工具：一份人才库，多个岗位并行评分，按权重实时排行。

![登录页](docs/screenshot-login.png)

![岗位设置、维度权重与排行榜](docs/screenshot.png)

## 它解决什么问题

批量筛简历有两个现实约束：一次只能看一个岗位，以及大模型很贵。

这个工具把两件事拆开了：

- **简历只进一次**，按内容哈希去重，进「人才库」，不属于任何岗位；
- **评分属于「岗位 × 人」**，同一个候选人换岗位不重新上传，只重新打分。

于是常见的动作变成：上传 20 份简历 → 为岗位 A 打分 → 换到岗位 B，直接从人才库挑人再打一次分 → 调权重看排名怎么变。

关键设计是**打分与排序分离**：大模型只负责按维度打绝对分，排名完全在前端按权重算。改权重立即重排，不再调用模型，也不花钱。这也意味着分数可解释——每个分数都带着一份基于简历原文的引用理由。

## 功能

- 岗位管理：JD 文本 + 可选维度与权重（8 个维度目录，每个岗位自选启用哪些）
- 人才库：PDF / DOCX 上传，自动解析文本，按内容哈希去重，一人一档
- 评分：大模型按 JD 在启用的维度上打分，输出分数、综合评语与原文引用
- 排行榜：维度雷达图、逐维度得分条、权重滑块即时重排
- 失效标记：JD 改版后旧分数标为「待重评」，可一键重评
- 团队：WorkBuddy 账号登录 + 成员白名单 + 管理员审批申请（可选，本地模式无此功能）

## 快速开始

```bash
cd src
npm install
npm run dev
```

打开 http://localhost:5173/ 。默认后端是 `local`：浏览器 IndexedDB + 免登录 + **模拟大模型**，不需要任何账号或密钥。

> 模拟大模型的分数是按关键词算的确定性假分数，只用来走通流程，不代表真实打分质量。

试一遍：新建岗位 → 粘贴 `demo/jd-financial-analyst.md` → 保存 JD → 把 `demo/resumes/` 里的虚构简历拖进左侧上传框（同一人多传一个格式可验证去重）。

数据只存在你自己的浏览器里，清掉 IndexedDB 即清空。

## 接到自己的云后端

生产环境用 WorkBuddy 云服务（数据库 + 文件存储 + OAuth 登录 + 平台大模型）。`src/adapters/workbuddy/schema.sql` 是完整的表结构与权限说明，[docs/custom-backend.md](docs/custom-backend.md) 是接入与联调清单。

要点：

1. 开启云服务，**关闭大模型的匿名访问**（否则未登录访客的调用会扣你的额度）
2. 按 `schema.sql` 建表，并配置行级权限：登录用户必须在 `members` 白名单里；`anon` 一律 revoke
3. 把 `VITE_WB_PUBLISHABLE_KEY` 写进 `src/.env.local`（已被 Git 忽略，模板见 `src/.env.example`）；`oauthRelayBaseUrl` 有可用默认值
4. 往 `members` 写一行管理员（`user_id` 形如 `wb:<uuid>`，`is_admin = true`）
5. `VITE_BACKEND=workbuddy npm run dev` 或 `npm run build`

`publishableKey` 不是密钥，它是应用标识（服务端校验页面 Origin），但**fork 之后必须换成自己的**，否则连的是别人的应用。所以它不进 Git：仓库里 `config.ts` 只有占位说明，真值放 `src/.env.local`。

## 架构

```
src/
├── core/         纯逻辑：权重、排序、提示词、校验、打分队列、去重哈希（不依赖 React 与 SDK）
├── adapters/     types.ts 定义接口；local/ 用 IndexedDB；workbuddy/ 用 SDK
├── components/   界面
├── hooks/        状态与副作用
└── tests/        单元、组件（vitest）与端到端（playwright）
```

`core/` 不认识后端，也不认识数据库列名；列名映射只出现在 `adapters/workbuddy/mapping.ts`。换后端只需要再写一个 adapter。

## 命令

在 `src/` 下执行。

| 命令 | 作用 |
|---|---|
| `npm run dev` | 开发服务器（本地后端） |
| `npm test` | 单元与组件测试（680 条） |
| `npm run typecheck` | 类型检查 |
| `npm run e2e` | 端到端测试，用本机 Chrome，含生产构建产物检查 |
| `npm run build` | 生产构建，读取 `src/.env.production`（默认 WorkBuddy 后端） |
| `VITE_BACKEND=local npm run build` | 不含 SDK 的本地构建 |

> 已知问题：`npm test` 有 4 条历史断言与当前实现不符（成员校验仍是邮箱时代的写法），尚未更新，其余 676 条通过。

## 数据与隐私

- `demo/` 里全部是**虚构简历**，人名、电话、邮箱均为示例，用于测试与演示；这些会随仓库公开。
- 真实简历不进仓库：`.gitignore` 排除了 `cvs/`。这个工具处理的是含手机号、邮箱的真人资料，请自行确认合规义务（告知、留存期限、访问范围）。
- 云端模式下所有成员共享同一份人才库——**任何成员都能看到全部简历**，这是设计意图，不是缺陷。若需要每人隔离，得给三张表加 `owner_id` 并改权限策略。
- 简历全文会发送给平台大模型用于打分，这是功能本身的要求。

## 许可证

MIT，见 [LICENSE](LICENSE)。
