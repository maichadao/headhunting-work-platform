# 接到自己的云后端

仓库里的代码开箱即跑的是 `local` 后端：IndexedDB + 免登录 + 模拟大模型，界面和流程完整，但分数是按关键词算的假分。要真实打分、要多人共享同一份人才库，得接自己的 WorkBuddy 云服务。

这一页是接入清单。表结构与权限的权威说明在 `src/adapters/workbuddy/schema.sql`——那份文件是可执行的建表 SQL 加注释，两者冲突时以它为准。

## 为什么不能直接用别人的部署

`publishableKey` 不是密钥，它是**应用标识**，服务端靠校验页面 Origin 判断来源。所以：

- 它不进 Git（`config.ts` 只有占位说明，真值在 `src/.env.local`）
- fork 之后必须换成自己的，否则连的是别人的应用
- 数据库和存储不是代码建的，`schema.sql` 只是给人看的说明，得在你自己的项目里执行

换句话说：**代码可复用，云端环境不可移植。**

## 五步

### 1. 开通云服务

数据库、文件存储、登录（WorkBuddy 统一登录）、大模型，四项都要。

**关闭大模型的匿名访问。** 否则任何未登录访客都能调你的额度。

### 2. 建表

在你的云服务里执行 `src/adapters/workbuddy/schema.sql`。五张表：

| 表 | 是什么 |
|---|---|
| `jobs` | 岗位：JD 文本、启用的维度与权重、JD 版本号 |
| `resumes` | 人才库：一份文件一行，`file_key` 是内容哈希，唯一 |
| `candidates` | 岗位 × 人的评分记录，`resume_id` 指向人才库 |
| `members` | 白名单：`user_id`（`wb:<uuid>`）、`display_name`、`is_admin` |
| `join_requests` | 申请加入：`status` 为 pending / approved / rejected |

### 3. 配权限

SQL 语法取决于平台，所以这部分写在 `schema.sql` 末尾的注释里而不是 SQL 里。要点：

1. `jobs`、`candidates`、`resumes`：登录用户的 `user_id` 必须在 `members` 里，否则读写都拒绝。`resumes` 是全共享的——同事上传的文件，下一位同事就该能打分。
2. `members`：应用**只读自己那一行**（`user_id = auth.uid()`）；INSERT / UPDATE 只给管理员，这样审批一条申请时应用能写入新成员。任何人不能从应用里删除成员。
3. `join_requests`：`SELECT` 限自己或管理员；`INSERT` 限自己且 `status = 'pending'`；`UPDATE` 只给管理员。
4. 存储：文件写在 `shared/<上传者 user_id>/resumes/…`，任何成员都能为 `shared/` 下任何文件签读链接并删除。
5. `anon` 上所有权限全部 revoke，`join_requests` 尤其。

管理员判定要走 `security definer` 函数，否则 `join_requests` 的策略读 `members` 会再触发 `members` 的策略，无限递归：

```sql
create or replace function wb_is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select is_admin from members where user_id = auth.uid()), false)
$$;
```

### 4. 填配置

```bash
cp src/.env.example src/.env.local
# 填入 VITE_WB_PUBLISHABLE_KEY=wbpk_<application id>_<32 位随机>
```

`VITE_WB_ENDPOINT` 留空：SDK 会跟随页面域名，写死的地址换域名发布后就失效。`VITE_WB_OAUTH_RELAY` 有默认值。

`import.meta.env` 是构建期内联的，改完要重启开发服务器或重新构建。

### 5. 加第一位管理员

```sql
insert into members (user_id, display_name, is_admin) values ('wb:<你的 uuid>', '<名字>', true);
```

`user_id` 从哪来：登录一次，被挡在无权限页时会显示你的用户 ID；或者看浏览器会话里的 JWT `sub`，前面加 `wb:`。

## 权限必须自测，界面不算边界

无权限页只是界面，挡不住直接调 SDK。上线前用**匿名、非成员、成员**三种身份各读一次 `jobs`、`candidates`、`resumes`（三张表）和 `shared/` 下的文件：

| 身份 | 期望 |
|---|---|
| 匿名 | 全部拒绝或 0 行 |
| 已登录但不在 `members` | 全部拒绝或 0 行，且提交申请后自己能看到那一条 |
| 成员 | 三张表都能读写 |

任何一项不符，不要上传真实简历。

## 联调清单

用 `demo/` 里的虚构简历走一遍，逐项确认：

1. 未登录只见登录页；点登录在同标签页跳走再回来，顶栏出现账户胶囊
2. 非成员登录后停在申请页，能看到自己的用户 ID，能提交申请
3. 管理员打开账户面板，队列里出现申请，点通过后对方刷新即可进
4. 建岗位 → 粘贴 `demo/jd-financial-analyst.md` → 保存 JD
5. 上传 `demo/resumes/` 里的 4 份 PDF + 2 份 DOCX，全部解析出文字并完成打分
6. 同一份简历再上传一次，不重复入库也不重复计费
7. 刷新后岗位、人才库、分数都在；抽屉里能下载原件
8. 第二个成员账号能看到第一个账号上传的简历，也能下载
9. 改权重排名立即变、不再调用模型；改 JD 后旧分数标记为「待重评」
10. 大模型日志里有调用记录，积分余额按预期下降

## 几个必须知道的行为

- **预览与正式环境共用同一份云数据。** 联调传的简历会一直留在云上，测试完要清理：岗位只能从数据库里删，同时删掉 `shared/` 下对应的文件。
- **所有成员共享同一份人才库。** 任何成员都能看到全部简历，包括修改和删除。这是设计意图，不是缺陷。要每人隔离得给三张表加 `owner_id` 并改策略。
- **积分记在应用绑定的账号上**，不是调用者各自的账号。谁点评分都花你的额度。默认模型是 `auto`（浮动倍率），想压成本可以在 `src/adapters/workbuddy/llm.ts` 里固定到便宜的档位。
- **简历全文会发给平台大模型**，这是打分本身的要求。接真人简历前请自行确认合规义务（告知、留存期限、访问范围）。
