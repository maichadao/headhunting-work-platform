# 内页重设计交付说明（2026-12-10）

在现有 React 应用上落地的版本，不是原型。对应交接文档 `prompts/handoff-redesign.md`。

## 一、改了哪些文件

| 文件 | 改动 |
|---|---|
| `src/components/TopBar.tsx` | 新增。实心底栏（`--deep`）+ 几何标识 + 「简历筛选」，右侧账户胶囊（首字头像、显示名、待审红点）。 |
| `src/components/AccountPanel.tsx` | 新增。右侧账户抽屉：身份（头像／显示名／管理员或成员徽标／用户 ID + 复制）、管理员专属待审队列、退出登录。普通成员整块不渲染。 |
| `src/components/Empty.tsx` | 新增。几何线稿 + 一句说明，空岗位与空排行榜共用。 |
| `src/components/JobSettings.tsx` | 新增。JD 与五维权重合并成一条可折叠的「岗位设置」，收起时显示岗位名 + 维度摘要（`5 个维度 · 学历背景 20%`）；JD 为空时默认展开。 |
| `src/components/JobEditor.tsx` | 只留 JD 编辑；待重评横幅上移到主区，`staleCount`/`onRescore` 两个入参随之去掉。 |
| `src/components/UploadZone.tsx` | 改成左栏底部的四行块（上传到／人才库／拖拽 PDF / DOCX／或点击选择文件），禁用态仍只显示 `disabledReason` 原文。 |
| `src/components/CandidateCard.tsx` | 行头重排：名次 → 姓名 + 标签 → 大号等宽分数 + 占比条 → 五维点阵；移除行头的小雷达。 |
| `src/components/Leaderboard.tsx` | 空态换成 `Empty`。 |
| `src/components/AuthGate.tsx` | 不再画自己的框；改为向 `children` 传 `(user, session)`，`session` 携带 `signOut`/`busy`/`error`/`canSignOut`/`label`。登录／无权限／校验失败四态不变。 |
| `src/App.tsx` | 组装外壳：顶栏 + 左栏（岗位列表 + 上传）+ 主区（岗位设置 → 待重评横幅 → 人才库提示 → 排行榜），账户抽屉挂在最外层。 |
| `src/styles.css` | 全套换色与结构：暖白内容底、深墨蓝框、琥珀强调；卡片只留排行榜；分数改用等宽数字；900px 以下重排。 |
| `src/tests/ui/authgate.test.tsx` | 测试桩 `Probe` 改为消费 `session`（渲染 label、退出登录、alert），断言不变。 |
| `src/tests/ui/app.test.tsx` | 内页标题断言 `简历智能筛选` → `简历筛选`（登录页标题未动）。 |
| `src/tests/e2e/helpers.ts` | 新增 `openSettings(page)`：岗位设置收起时先展开；`saveJd` 内部先调用。 |
| `src/tests/e2e/flow.spec.ts` | 刷新后读 JD 一步前加 `openSettings(page)`（新默认是收起）。 |
| `src/tests/ui/membership.test.tsx` | 「成员管理按钮」一组改为「账户面板里的成员队列」：先点账户，再断言队列；非管理员改为「面板里没有队列且不拉取」。 |

未动：`src/core/`、`src/adapters/`、`vite.config.ts`、`.env.production`、`prompts/`、`demo/`、`cvs/`。

## 二、现在的页面结构

```
[ 实心顶栏 54px ]  简历筛选 ············· 账户（首字头像 + 名字 + 待审红点）
┌ 左栏 268px ──────────────┬ 主区 ────────────────────────────────┐
│ 岗位（可滚动）            │ 岗位设置 ▸  岗位名 · 5 个维度 · 学历背景 20% │
│ · 高级财务分析师          │ ─────────────────────────────────── │
│ · …                      │ 排行榜                共 4 位 · 按综合分 │
│ + 新建岗位                │ ┌ 1 林晓雯  24.0 分 ▁▁▁●○○○○ ┐      │
│ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ │ │   展开：雷达 + 五维理由与引用 │      │
│ 上传到／人才库            │ └──────────────────────────────┘      │
│ 拖拽 PDF / DOCX          │ …                                    │
└──────────────────────────┴──────────────────────────────────────┘
```

- 账户抽屉（宽 392px，Esc 或点遮罩关闭）：身份 → 用户 ID → 成员管理（仅管理员）→ 退出登录。
- 900px 以下：左栏变成顶部吸顶横条（岗位横向滚动 + 「＋ 拖拽 PDF/DOCX」按钮），账户抽屉整屏，行内只留名次／姓名／分数／状态，五维点阵、理由、引用收起。
- 分数：25px 等宽数字（`tabular-nums`）+ 与数字同宽的 4px 占比条 + 行末五点竖排（亮度随分数）。

## 三、更新的测试断言及原因

- `authgate.test.tsx`：顶栏不再由 `AuthGate` 画，改为由应用画。测试桩改成最小外壳：用 `session.label` 显示身份、`session.canSignOut` 决定是否出现「退出登录」、`session.error` 用 `role=alert` 呈现。覆盖点不变（登录后才挂载、退出后卸载、失败要报错）。
- `app.test.tsx`：内页一级标题从「简历智能筛选」改成顶栏品牌「简历筛选」。无权限页那条 `level: 1` 断言仍为 null，未改语义。
- `membership.test.tsx`：入口从「标题旁的成员管理按钮」搬进账户抽屉。原「管理员看到入口／非管理员看不到」改为「打开账户面板后有／没有成员队列」，仍断言 `isAdmin` 只问一次、非管理员不拉取队列、本地后端全流程可通过。

## 四、跑过的命令与结果

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过，无输出 |
| `npx vitest run` | **675 passed / 5 failed**，失败项与交接文档列明的五个完全一致（4 条 email 时代旧断言 + 1 条 `config.ts` 已填真实配置） |
| `npm run dev` | http://localhost:5173 正常，控制台无报错 |
| `npm run e2e` | **4 passed**。`flow.spec.ts` 补一步 `openSettings(page)`（刷新后岗位设置默认收起，读 JD 前要先展开）；`helpers.ts` 新增该辅助函数，`saveJd` 内部也先调它 |
| Playwright 脚本（临时，未入库） | 1440×900 与 390×844 截图，另加：长岗位名（21 字）、超长候选人姓名、三行推荐理由、空态。`html.scrollWidth === clientWidth`，无横向溢出；移动端岗位条内部滚动（435 > 172）属预期 |

截图在 `docs/prototype/redesign/`：`desktop-1440.png`、`desktop-1440-settings.png`、`desktop-1440-account.png`、`desktop-1440-empty.png`、`desktop-1440-longtext.png`、`mobile-390.png`、`mobile-390-longtext.png`。

## 五、已知未做

- 未提交、未发布。线上仍是 `62d1199`。
- 管理员「移出成员／清掉已拒申请」入口未做（交接文档里也没要求）。
- 「登录已过期」提示文案未改。
- 模型未固定，仍取首个可用 = `auto`（浮动倍率）。
