# 简历智能筛选平台 · 设计文档

> 本文写于 2026-12-09，记录当时的方案与计划，正文未改动。
> 文中的 `docs/prototype/`、`prompts/workbuddy-build.md`、`prompts/handoff-*.md` 属工作过程材料，未随仓库公开；现行的接入与联调清单见 [custom-backend.md](../custom-backend.md)。

- 日期：2026-12-09
- 状态：已实现，待 WorkBuddy 联调（设计确认于 2026-12-09）
- 定位：内部演示 Demo，后续通过 WorkBuddy 发布为网站应用

## 1. 意图

猎头团队拿到一个岗位 JD 和几十份简历后，需要快速找出最匹配的人。本平台让大模型**针对该 JD**，在可选的特征维度上给每位候选人打分，并给出**基于简历原文的理由**；团队按权重得到排行榜，新简历上传后自动进榜。

成功标准：
- 放进一个 JD 和几十份简历，几分钟内得到可信的排序。
- 每一分都能追溯到简历里的原文，猎头能一眼判断"这分打得对不对"。
- 调权重或取消勾选维度时，榜单即时重排，不需要重新调大模型。

## 2. 目标 / 非目标 / 反目标

目标
- 以岗位为单位：每个岗位有自己的 JD、维度选择、权重和榜单。
- 批量上传 PDF / DOCX 简历，逐份解析、打分、入榜。
- 候选人卡片：综合分 → 维度雷达图 → 每维度评分理由（附原文引用）。
- 团队成员登录后共享同一份数据。

非目标（v1 不做）
- 对外开放给客户、多角色权限。
- 扫描版 PDF 的 OCR。
- 自定义新维度（数据结构预留，界面不做）。
- 一票否决类硬性条件筛选、导出报告、实时多人协同。

反目标（做出来也算失败的情况）
- 分数依据性别、年龄、籍贯、婚育、民族、政治面貌、照片等受保护信息。
- 理由里出现简历中没有的"事实"而界面不提示。
- 每动一次权重就重新调用大模型。

## 3. 约束（来自 WorkBuddy 官方文档，2026-12 核查）

- 大模型：在需求中说明"接入大模型"，平台自动接入，无需 API Key；**文档未说明调用接口形式**。
- 云服务（腾讯云 CloudBase）：数据库、身份认证、文件存储（单文件 ≤ 20MB）。
  - 预览和正式环境共用数据；云服务开启后无法单独关闭。
  - 资源点按月计，用尽后云服务暂停。
- "发布后，任何获得链接的人都可以访问应用" → 简历含手机号、邮箱，必须登录 + 白名单。
- WorkBuddy 会读取工作目录下的 `AGENTS.md` 和 `.codebuddy/` 配置；`CLAUDE.md` 文档未提及。
- 现有 Vite + React + TS 项目可直接接管、装 npm 依赖、发布（WorkBuddy 自述，2026-12-09）。
  发布要求：监听 `$PORT`、绑定 `0.0.0.0`，`vite.config.ts` 需设 `server.host = "0.0.0.0"` 与 `server.allowedHosts`。

### 3.1 WorkBuddy Cloud SDK（已读 `@tencent-ai/workbuddy-cloud-sdk@0.1.4` 类型定义核实）

- 一个客户端 `createWorkBuddyCloud({ endpoint, publishableKey, oauthRelayBaseUrl })`，四个模块：`auth` / `database` / `storage` / `llm`。三项配置是公开配置，开通云服务后由 WorkBuddy 提供。
- `database`：PostgREST 风格的**关系型**接口（`from('表').select().eq().order()`、`insert` / `update` / `delete`），不是文档型集合。
- `storage`：固定 bucket，`upload(path, file)`、`createSignedUrl(path, ttl)`、`remove(paths)`；团队共享文件用 `sharedPath(ownerId, 相对路径)`。
- `llm`：前端直接调用 `cloud.llm.chat.completions.create()`，不需要云函数。
  - 只支持流式（`stream: true`），需要自己把片段拼成完整文本。
  - `messages[0]` 必须是 `system`。
  - 支持 `response_format: { type: 'json_object' }`、`temperature`、`max_tokens`、`signal`。
  - 模型 id 从 `cloud.llm.models.list()` 取；`maxInputTokens` 按模型给出。
  - 出错时抛 `CloudOpenAIError`，带 `status` 和 `retryAfterMs`（限流时用）。
  - 每次调用消耗积分（`usage.credit`）；若设为匿名可访问，未登录访客的调用也扣账号积分 → **必须关闭 LLM 匿名访问**。

### 3.2 参考样例 pet-health（WorkBuddy 一句话生成）

- 能确认的：登录（WorkBuddy / 微信 / 手机验证码）、`sharedPath` 共享上传、多表读写这一套能跑通。
- 不照搬的：全部逻辑写在一个 36KB 的 `index.html` 里，没有测试；SDK 通过 CDN 引用 `@dev` 标签，版本不固定。本项目改为 npm 安装并锁定版本，核心逻辑配单元测试。

## 4. 方案选择

| 方案 | 做法 | 取舍 |
|---|---|---|
| A | 只出原型 + 提示词，代码全交 WorkBuddy | 最贴合平台，但核心逻辑质量不可控 |
| B | 自建完整前后端再交 WorkBuddy | 后端会被 CloudBase 体系推翻，白做 |
| **C（已选）** | 前端 + 核心逻辑由我们写死并验证；"调大模型""存数据"两个适配层留给 WorkBuddy 接 | WorkBuddy 改动面最小；需约束它不重写项目 |

选 C 的原因：确定的逻辑（加权、排序、引用核验、解析）先写死验证，不确定的平台接口隔离在两个文件里。

## 5. 架构

```
浏览器（React + Vite + TypeScript）
 ├─ UI：岗位列表 / JD 编辑 / 维度与权重面板 / 上传区 / 排行榜 / 候选人卡片
 ├─ core/（纯函数，有单元测试，WorkBuddy 不改）
 │   ├─ parse    PDF(pdfjs-dist) / DOCX(mammoth) → 纯文本
 │   ├─ redact   打分前剔除受保护字段行（性别/年龄/出生/籍贯/民族/政治面貌/婚育）
 │   ├─ prompt   组装打分提示词
 │   ├─ validate 校验 LLM 返回 JSON；逐条核验引用是否出现在原文
 │   ├─ rank     按权重计算综合分并排序（前端实时）；displayStatus() 推导 stale
 │   ├─ retry    重试：校验失败最多重试 2 次；限流按 retryAfterMs 等待，最多 5 次
 │   ├─ lifecycle JD / 维度修改规则（只改空白不升 jdVersion）；哪些候选人需要（重新）打分
 │   ├─ scoring  单个候选人的打分（补缺失维度、失败保留旧分、清租约）
 │   └─ queue    打分队列，并发 2；领取任务时写租约
 │               （scoringBy + scoringStartedAt），他人跳过 5 分钟内的租约，
 │               超时视为中断、可被任何成员重新领取（我方决定：v1 队列在浏览器跑，
 │               上传者关页面后，由下一个打开该岗位的成员续跑；若打开时对方的租约还没过期，该候选人先显示“打分中”，租约到期后需重新打开岗位或刷新页面才会被接管）
 └─ adapters/
     ├─ types.ts    接口定义（core 只依赖这里）
     │    LLMClient { complete(system, user, { signal }): Promise<string> }
     │      限流时抛 RateLimitError(retryAfterMs)，queue 按它等待后重试
     │    Storage   { jobs / candidates / members 的增删改查 + 简历文件上传/取链接
     │                + claimCandidate（原子抢租约）+ saveIfLeased（持租约时才写；租约被接管或记录已删则写 0 行） }
     │    Auth      { currentUser / signIn / signOut / isMember }
     ├─ local/      IndexedDB + 模拟 LLM + 免登录（本地开发与演示，默认启用）
     └─ workbuddy/  基于 workbuddy-cloud-sdk 的实现（我方先按 SDK 类型写好并通过类型检查；
                    WorkBuddy 负责开通云服务、建表、配权限、填 publicConfig、联调）
     切换方式：环境变量 VITE_BACKEND=local | workbuddy
```

关键决定：**大模型只打维度分，综合分由前端算**。
- 调权重、取消勾选维度 → 前端即时重排，零调用。
- 勾选一个从未打过分的维度 → 只对缺该维度的候选人补打这一个维度；已有分数的维度不再调用。
- 修改 JD → 该岗位所有候选人标记"待重评"，用户点"重新评分"后批量重打（JD 变了，分数前提就变了）。
- 上传新简历 → 只对新候选人打分，完成后插入榜单。

## 6. 特征维度（v1 预置 8 个，默认勾选前 5 个）

| key | 名称 | 评什么（相对 JD） | 默认 |
|---|---|---|---|
| `education` | 学历背景 | 学历层次、院校、专业与 JD 要求的契合 | ✔ |
| `domain_fit` | 专业/行业相关度 | 过往行业、专业方向与岗位的相关程度 | ✔ |
| `experience` | 工作经验深度 | 相关经验年限、职责复杂度、独立负责程度 | ✔ |
| `skills` | 核心技能匹配 | JD 列出的硬技能/工具/方法在简历中的证据 | ✔ |
| `achievements` | 量化业绩成果 | 有数字支撑的成果、项目产出 | ✔ |
| `stability` | 职业稳定性 | 任职时长、跳槽频率、空窗期 | |
| `growth` | 成长轨迹 | 职级/职责是否逐步提升 | |
| `credentials` | 语言与证书 | 外语水平、与岗位相关的资格证书 | |

维度定义存为配置数组（`src/core/dimensions.ts`），每项含 key、名称、评分说明、0/5/10 分锚点描述。改维度只改配置。

## 7. 权重设计

- 每个已勾选维度设"重要程度" 1–5 级（默认 3），界面用 5 个圆点 / 滑块。
- 归一化：`w_i = level_i / Σ level`，界面实时显示百分比（如"学历 15%"）。
- 综合分：`total = Σ (score_i × w_i) × 10`，范围 0–100，保留 1 位小数。
- 未勾选维度不参与计算；勾选但尚未打分的维度显示"待评"，该候选人综合分标"不完整"并排在完整者之后。
- 预设模板（一键套用）：均衡 / 重经验 / 重潜力（应届）。

## 8. 打分规则（写进提示词）

- 每维度 0–10 整数分，必须对照 JD 打，且附 1–3 条**简历原文引用**和一句理由。
- 简历未提供信息 → 该维度 `score: null, status: "not_mentioned"`，不许推测；计算时按 0 分处理并在界面标注"未提及"。
- 禁止使用受保护信息；`redact` 先在代码层剔除这些行，提示词再强调一次（双保险）。
- 联系方式不脱敏。用户 2026-12-09 先决定“正式环境只放虚构简历”，随后更正：**以后用的都是真人简历，只是数量不同**，所以保护真人隐私靠的是权限（见 §11），不靠脱敏。
- 一份简历一次调用，覆盖所有已勾选维度（简历约 1–3 千字，上下文足够）；补打新维度时只请求缺失维度（我方决定）。
- 输出严格 JSON；`validate` 校验字段与范围，失败重试 2 次。
- 引用核验：每条引用去空白后做子串匹配，匹配不上标"⚠ 未能在原文中核实"，不静默删除。
- 另输出一句 `summary`（不超过 60 字的总体评价），只基于事实。
- 提示词文本存放在 `prompts/scoring-prompt.md`，代码运行时从 `src/core/prompt.ts` 引用同一份内容（构建时导入）。

## 9. 数据模型

```ts
Job {
  id, title, jd: string,
  jdVersion: number,              // 每次修改 JD +1
  dimensions: { key, enabled, level }[],
  createdAt, updatedAt
}
Candidate {
  id, jobId, name,                // name 由大模型从简历中提取，失败用文件名
  resumePath, fileName, resumeText, // resumePath 为文件存储路径；resumeText 为解析后全文
  status: 'parsing' | 'scoring' | 'done' | 'failed',   // 入库的只有这四个
  scoredJdVersion: number,        // 打分时的 Job.jdVersion
  scoringBy?, scoringStartedAt?,  // 打分租约（见 §5 queue）
  scores: Record<dimKey, {
    score: number | null,
    status: 'ok' | 'not_mentioned',
    reason: string,
    evidence: { quote: string, verified: boolean }[]
  }>,
  summary: string, error?: string,
  createdAt
}
```

综合分不入库，前端按当前权重即时算。`stale`（待重评）也不入库：界面状态由 `core/rank.ts` 的 `displayStatus()` 推导，`status === 'done'` 且 `scoredJdVersion ≠ Job.jdVersion` 时显示为 `stale`。存成字段的话，改 JD 要批量改写所有候选人，多人同时操作时容易漏改。

落到 WorkBuddy 关系型数据库时：三张表 `jobs`、`candidates`、`members`（`email` 一列），字段改用 snake_case（`jd_version`、`scored_jd_version`、`resume_path` 等）；`dimensions` 和 `scores` 存 JSON 列，不拆子表（我方决定：几十条数据规模下拆表只增加复杂度）。字段名映射只在 `adapters/workbuddy/` 里做，core 一律用上面的 camelCase。原始简历放文件存储 `sharedPath(上传者id, 'resumes/{jobId}/{candidateId}-{文件名}')`。

## 10. 界面

```
┌───────────────┬──────────────────────────────────────────────┐
│ 岗位列表       │ 岗位：高级财务分析师            [编辑 JD]     │
│ + 新建岗位     │ ┌ 维度与权重 ─────────────────────────────┐ │
│ ▸ 高级财务分析师│ │ ☑ 学历背景   ●●●○○ 15%                  │ │
│   外贸专员     │ │ ☑ 核心技能   ●●●●● 25%   ☐ 职业稳定性   │ │
│               │ │ 模板：[均衡][重经验][重潜力]              │ │
│               │ └─────────────────────────────────────────┘ │
│               │ [ 拖拽 PDF/DOCX 到此上传 ]  进度 12/30       │
│               │ 排行榜（按综合分降序）                       │
│               │ ┌#1 张三  86.5 ──────────────────────────┐ │
│               │ │ [雷达图]  一句话总结                     │ │
│               │ │ ▸ 核心技能 9/10：理由… “引用原文” ✓      │ │
│               │ │ ▸ 学历背景 7/10：理由… “引用原文” ⚠      │ │
│               │ └──────────────────────────────────────────┘ │
│               │ ┌#2 李四  78.0 （折叠，点击展开）           ┐ │
└───────────────┴──────────────────────────────────────────────┘
```

- 卡片默认折叠只显示名次、姓名、综合分、迷你雷达图；第 1 名默认展开。
- 雷达图用 ECharts，只画已勾选维度；`not_mentioned` 画 0 并在图例标注。
- 新候选人打分完成时插入榜单，并短暂高亮。
- 可查看简历原文（侧滑面板），引用处高亮。
- 状态徽标：解析中 / 打分中 / 失败（可重试）/ 待重评。

## 11. 登录与安全

- 用 WorkBuddy 统一登录（v1 界面只提供这一种入口，没有邮箱密码登录）；非白名单账号登录后只看到"无权限"。
- 白名单存在 `members` 表（仅 email 一列），v1 不做应用内管理界面，由你在 WorkBuddy 的数据库管理页中手工增删（我方决定：避免引入管理员角色）。
- 所有数据只对已登录白名单成员可读写（数据库权限规则，建表和权限要求见 `src/adapters/workbuddy/schema.sql`）。
- 前端的“无权限”页只是界面：应用只在确认登录且在白名单后才读取任何数据，真正的访问控制必须由数据库和文件存储的权限规则承担，仓库里的 `schema.sql` 只列出了要求，并没有实施。
- 一个已登录的非成员能否直接调 SDK 读写数据，只能在真实的 WorkBuddy 项目里验证；联调清单第 2 节和第 4 节第 2 项要求逐项测试匿名、非成员、成员。撤销成员后，已打开的页面不会立刻失效：刷新或重新登录后才会重新检查。
- 本地开发版无登录。
- 预览与正式共用数据，真人简历联调会一直留在云上：必须先通过权限验证才能上传真人简历，联调结束后清理（见 §13、AGENTS.md「数据安全」）。自动化测试只用虚构简历。

## 12. 工作目录约定

```
headhunting-work-platform/
├── AGENTS.md              # 给 WorkBuddy / 任何 AI 的项目规则（WorkBuddy 已确认会读）
├── CLAUDE.md              # 一行：见 AGENTS.md（避免两份规则漂移）
├── README.md              # 人看的：是什么、怎么跑
├── .gitignore             # 忽略 cvs/、node_modules/、dist/、data/
├── docs/
│   ├── design/            # 本设计文档
│   ├── plans/             # 实施计划
│   └── prototype/         # 单文件可点击 HTML 原型（假数据）
├── demo/                  # 虚构 JD 与简历（演示和测试用）
├── scripts/               # 辅助脚本（如生成演示简历）
├── prompts/
│   ├── scoring-prompt.md  # 运行时打分提示词（唯一来源）
│   └── workbuddy-build.md # 交给 WorkBuddy 的接入与发布提示词
├── src/                   # 应用代码（Vite 项目根）
│   ├── core/  adapters/  components/  hooks/
│   └── tests/
└── cvs/                   # 真人简历，含个人信息，不进 Git；权限验证通过后才能上传到 WorkBuddy 联调
```

`AGENTS.md` 写明的硬规则：
- 只允许修改 `src/adapters/` 和 WorkBuddy 自身需要的配置文件；改 `src/core/` 前必须说明原因。
- 不得改动数据结构字段名；新增字段可以。
- 打分提示词只在 `prompts/scoring-prompt.md` 修改。
- 改完运行 `npm test`，全部通过才算完成。

## 13. 交给 WorkBuddy 的工作（写入 `prompts/workbuddy-build.md`）

探路已完成（2026-12-09，见 §3）：WorkBuddy 能接管现有项目，大模型在前端用 SDK 调用。因此 `adapters/workbuddy/` 由我们先写好，WorkBuddy 的工作缩小为：

1. 开通云服务：数据库、文件存储、登录（WorkBuddy 统一登录），`enable_llm`，**关闭 LLM 匿名访问**。
2. 按 §9 建三张表，配权限：只有 `members` 中的邮箱可读写 `jobs` / `candidates` / 简历文件。
3. 把 `endpoint` / `publishableKey` / `oauthRelayBaseUrl` 填进 `src/adapters/workbuddy/config.ts`。
4. 设 `VITE_BACKEND=workbuddy`，按发布要求调整 `vite.config.ts`。
5. 联调：SDK 行为与我们的实现不一致时，只改 `src/adapters/workbuddy/`。
6. 跑 `npm test`；权限验证通过后，用虚构简历走一遍全流程，再用 `cvs/` 的真人简历联调；清理测试数据，再发布。

## 14. 验证

- 单元测试：`rank`（权重归一化、排序、不完整候选人排序）、`validate`（非法 JSON、越界分数、引用核验）、`redact`、`parse`（用虚构 PDF/DOCX 夹具）。
- 端到端：本地模拟 LLM 下跑通"新建岗位 → 上传 → 打分 → 排行 → 调权重 → 改 JD 重评"。
- 真实效果：真实模型只能在 WorkBuddy 的云环境里调用，本机的模拟模型验证不了提示词质量和注入防护。先用 `demo/` 的 6 份虚构简历 + 财务分析师 JD，按 `prompts/workbuddy-build.md` 联调清单第 8 项人工抽查；权限验证通过后，再用 `cvs/` 的真人简历复核一次。真人简历不进自动化测试。

## 15. 留给实现者自行决定

- 组件库与样式（建议 Tailwind，保持轻量）、状态管理方式。
- 模拟 LLM 的具体输出（按关键词生成确定性的假分数即可）。
- 文件名到姓名的兜底规则、卡片动画细节。
- 模型选择：默认取 `models.list()` 中第一个未禁用的模型，可用 `VITE_LLM_MODEL` 指定；`temperature` 设 0.2（我方决定，联调后按效果调整）。
