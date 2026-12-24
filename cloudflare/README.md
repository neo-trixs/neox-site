# Cloudflare 数据服务器（neox.loc.cc 的数据后端）

站点本身是静态页（GitHub Pages），**唯一动态部分是这里**：一个 Worker + D1 库。

- Worker: `neox-site-data` → https://neox-site-data.3tsn.workers.dev
- D1: `neox_site`（database_id `954f0425-cafb-4e61-a2f5-23d537740ed5`）
- 源码: `cloudflare/worker.js` · `cloudflare/wrangler.toml` · `cloudflare/schema.sql` · `cloudflare/migrations/0002_attribution.sql`
- 密钥: `ADMIN_TOKEN` 只存在 Cloudflare secret 里，不入仓

## 接口

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/health` | 存活 + D1 可达 |
| POST | `/api/visit` | 记录一次访问（path/referrer/国家/UA + 归因），返回今日与累计 |
| POST | `/api/event` | 记录转化事件（白名单见下） |
| GET | `/api/stats` | 汇总：总数/今日/热门路径/国家 + `sources` / `events` / `leads` |
| POST | `/api/message` | 留言入库（同 IP 每小时 ≤5 条）+ 可选通知 |
| GET | `/api/messages` | 读留言（含 source/medium/campaign），需 `Authorization: Bearer $ADMIN_TOKEN` |
| DELETE | `/api/messages/:id` | 删留言，同上 |

CORS 白名单：`https://neox.loc.cc`、`https://neo-trixs.github.io`、本机 4173。

### 归因字段

`POST /api/visit`、`POST /api/event`、`POST /api/message` 均可带：

- 顶层 `utm_source` / `utm_medium` / `utm_campaign` / `utm_content` / `utm_term`
- 或嵌套 `utm: { utm_source, utm_medium, utm_campaign, utm_content, utm_term }`
- `referrer` / `ref`（visit 用；无 utm_source 时从 referrer 主机名派生 `source`，去 `www.`）
- 无显式 source 且无 referrer 时 `source = 'direct'`

字符串统一去控制字符并截断（归因字段 ≤128，path ≤200，message body ≤4000）。

### 事件白名单（`POST /api/event`）

请求体：`{ event, path, detail, utm_source/medium/campaign 或 utm, session }`

允许的 `event`：`cta_click`、`copy_command`、`outbound_click`、`lead_submit`、`pricing_view`。
其它值返回 `400 { ok:false, error:'invalid event' }`。成功返回 `{ ok:true }`。

### 留言通知

`POST /api/message` 成功入库后异步尝试通知（`ctx.waitUntil`，所有错误被吞掉，不影响入库与返回 `{ ok:true, id, notified }`）：

| 环境变量 | 通道 |
|---|---|
| `NOTIFY_WEBHOOK` | POST JSON `{ type:'new_message', id, ts, name, email, body, source, path }` |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | Telegram `sendMessage` |
| `RESEND_API_KEY` + `NOTIFY_TO` + `NOTIFY_FROM` | POST `https://api.resend.com/emails` |

都未配置时返回 `notified:false`；至少一个通道成功时 `notified:true`。

## 数据库迁移与部署顺序

新库直接用 `schema.sql` 初始化。已有库需**先应用迁移，再部署 Worker**：

```bash
cd cloudflare/
npx wrangler d1 execute neox_site --remote --file migrations/0002_attribution.sql
npx wrangler deploy
```

> 注意：D1 SQLite 不支持 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`，`0002_attribution.sql` 是一次性迁移，只能对旧 schema 执行一次；重复执行会报 duplicate column 错误。全新安装请直接执行 `schema.sql`。

## 测试

纯 Node（`node --test`，无需 wrangler），使用 fake D1 与 mocked `fetch`：

```bash
node --check cloudflare/worker.js
node --test cloudflare/worker.test.mjs
# 或
npm run test:worker
```

## 页面上用到的地方

`index.html` 页脚：实时来访计数（POST `/api/visit`）+ 留言表单（POST `/api/message`），并可上报 `POST /api/event`。
页面里不含任何密钥。
