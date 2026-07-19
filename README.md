# SayStickerBot for Cloudflare Workers

SayStickerBot 的 Cloudflare Workers 重写版。它接收 Telegram Webhook，把转发
消息的发送者头像、显示名和文字交给 StickerGenerator 的 `SaySticker`
模板生成 WebP，并继续写入旧 C++ 版兼容的 Telegram 贴图包。

旧 C++ 代码保留在 `legacy-cpp` 分支；`master` 是 Workers 版本。

## 功能

- 私聊转发文字消息即可生成并收录语录贴纸。
- Bot API 无法读取头像时，若转发来源带公开用户名，则回退读取
  `t.me/<username>` 的公开头像。
- 同一用户、同一段文字只保存一次，重复转发直接复用 Telegram `file_id`。
- 贴图包名称保持旧版格式：
  `Say_<username_or_userID>_by_<BotUsername>`。
- 单个贴图包达到 120 张后自动使用 `_2`、`_3` 续卷。
- `/list` 查看自己的语录；`/list @username` 按用户名查看。
- `/delete <id>` 只允许删除消息发送者本人的语录。
- Inline mode 保留旧版查询语法：
  - `关键字`：按内容模糊搜索；
  - `@用户`：按用户名模糊搜索；
  - `@用户 关键字`：用户名精确匹配、内容模糊搜索；
  - 空查询：返回最新 20 条。
- 一次性 OptOut 命令会先永久停用用户，再清除 D1 记录并尽力删除 Telegram
  贴纸。
- Webhook secret 验证、头像短时签名代理、外部请求超时与大小/格式校验。

## 数据

结构化数据使用 Cloudflare D1，而不是 KV：

- `messages` 保存旧数据库中的 ID、用户 ID、用户名、文字和 Telegram
  `file_id`；
- `user_options` 保存永久 OptOut 状态。

头像和贴纸文件不存入 D1。头像只通过 5 分钟有效的签名 `/asset/...` URL
临时提供给 StickerGenerator；Bot Token 不会出现在生成 URL 或数据库中。

## 创建与配置

需要 Node.js 22：

```sh
npm ci
```

创建与 Worker 同名的 D1：

```sh
npx wrangler d1 create tgbot-saysticker
```

把命令返回的 `database_id` 写入 `wrangler.toml`，然后应用迁移：

```sh
npx wrangler d1 migrations apply tgbot-saysticker --remote
```

设置运行时配置：

```sh
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ASSET_SIGNING_SECRET
npx wrangler secret put BOT_USERNAME
```

`ASSET_SIGNING_SECRET` 可选；未配置时使用 Bot Token 作为 HMAC key。
`BOT_USERNAME` 不包含 `@`，应与当前机器人用户名一致，否则旧贴图包名称
无法衔接。未配置时 Worker 会像 `TG_ThrowItBot` 一样通过 Telegram `getMe`
获取。

部署：

```sh
npm run deploy
```

配置 Telegram Webhook：

```sh
TELEGRAM_BOT_TOKEN='...' \
TELEGRAM_WEBHOOK_SECRET='...' \
npm run webhook:set -- https://tgbot-saysticker.<account>.workers.dev
```

最后在 [@BotFather](https://t.me/BotFather) 使用 `/setinline` 启用 inline
mode。

## 迁移旧数据库

不要把历史数据库或导出的 SQL 提交到公开仓库。先生成本地 SQL：

```sh
python3 scripts/export-legacy-db.py \
  ../TG_SayStickerBot-UsersData.db \
  --output legacy-data.sql
```

脚本会先执行 SQLite 完整性检查，再保留原始 `messages.id` 和 Telegram
`fileId`。导入远端 D1：

```sh
npx wrangler d1 execute tgbot-saysticker \
  --remote \
  --file legacy-data.sql
```

导入完成后核对数量：

```sh
npx wrangler d1 execute tgbot-saysticker \
  --remote \
  --command 'SELECT COUNT(*) AS count FROM messages'
```

`legacy-data.sql` 已加入 `.gitignore`，确认迁移后可从本机删除。

## CI

推送 `master` 后，GitHub Actions 会：

1. `npm ci`
2. `npm test`
3. 应用 D1 migrations
4. 部署 `tgbot-saysticker`

仓库需要配置：

- `CF_ACCOUNT_ID`
- `CF_API_TOKEN`

Telegram secrets 是 Worker 运行时 secrets，GitHub Actions 部署不会覆盖。

## 配置项

| 名称 | 类型 | 用途 |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Secret，必需 | Telegram Bot API token。 |
| `TELEGRAM_WEBHOOK_SECRET` | Secret，必需 | 验证 Telegram Webhook。 |
| `ASSET_SIGNING_SECRET` | Secret，建议 | 签发短时头像代理 URL。 |
| `BOT_USERNAME` | Secret，建议 | 兼容旧贴图包名称；缺省时调用 `getMe`。 |
| `PUBLIC_BASE_URL` | Variable，可选 | 自定义 Worker 公网根地址。 |
| `STICKER_GENERATOR_URL` | Variable | StickerGenerator 地址。 |
| `SAY_STICKER_TEMPLATE_URL` | Variable | 完整版 SaySticker 模板地址。 |
| `DB` | D1 binding | 语录与 OptOut 数据。 |

## HTTP 路由

- `POST /webhook`：Telegram Webhook。
- `GET /asset/<signed-token>`：短时 Telegram 头像代理。
- `GET /health`：健康检查，不返回 secret。

## 开发

```sh
npm test
npm run dev
```

`.dev.vars` 示例：

```dotenv
TELEGRAM_BOT_TOKEN=123456:replace-me
TELEGRAM_WEBHOOK_SECRET=replace_me
ASSET_SIGNING_SECRET=replace_me_too
BOT_USERNAME=SayStkBot
PUBLIC_BASE_URL=https://your-tunnel.example
```
