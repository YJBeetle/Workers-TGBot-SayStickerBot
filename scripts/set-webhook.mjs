const token = process.env.TELEGRAM_BOT_TOKEN
const secret = process.env.TELEGRAM_WEBHOOK_SECRET
const baseUrl = process.argv[2] || process.env.WEBHOOK_URL

if (!token || !secret || !baseUrl) {
  console.error(
    'Usage: TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... ' +
    'npm run webhook:set -- https://your-worker.example'
  )
  process.exit(2)
}
if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
  console.error('TELEGRAM_WEBHOOK_SECRET contains unsupported characters.')
  process.exit(2)
}

const webhookUrl = new URL('/webhook', baseUrl).href
if (!webhookUrl.startsWith('https://')) {
  console.error('Webhook URL must use HTTPS.')
  process.exit(2)
}

async function telegram(method, parameters = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(parameters),
  })
  const body = await response.json()
  if (!response.ok || !body.ok) {
    throw new Error(`${method}: ${body.description || `HTTP ${response.status}`}`)
  }
  return body.result
}

try {
  const bot = await telegram('getMe')
  await telegram('setMyCommands', {
    commands: [
      { command: 'help', description: '查看使用帮助' },
      { command: 'list', description: '查看自己的语录' },
      { command: 'delete', description: '删除自己的指定语录' },
    ],
  })
  await telegram('setWebhook', {
    url: webhookUrl,
    secret_token: secret,
    allowed_updates: ['message', 'inline_query'],
    drop_pending_updates: process.env.DROP_PENDING_UPDATES === '1',
  })
  console.log(`Webhook configured for @${bot.username}: ${webhookUrl}`)
  console.log(`Set BOT_USERNAME=${bot.username} in the Worker configuration.`)
  console.log('Remember to enable inline mode with /setinline in @BotFather.')
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
