import { constantTimeEqual, telegramFileUrl, verifyAssetToken } from './crypto.js'
import { QuoteStore } from './database.js'
import { errorSummary, ServiceError } from './errors.js'
import { handleUpdate } from './handler.js'
import { fetchWithTimeout } from './http.js'
import { TelegramApi } from './telegram.js'

function json(value, status = 200) {
  return Response.json(value, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function requiredConfiguration(env) {
  const missing = []
  if (!env.TELEGRAM_BOT_TOKEN) missing.push('TELEGRAM_BOT_TOKEN')
  if (!env.TELEGRAM_WEBHOOK_SECRET) missing.push('TELEGRAM_WEBHOOK_SECRET')
  if (!env.DB) missing.push('DB')
  return missing
}

function botIdFromToken(token) {
  const id = Number(token.split(':', 1)[0])
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ServiceError('Worker', 'TELEGRAM_BOT_TOKEN has an invalid bot id')
  }
  return id
}

function withDeadline(promise, milliseconds) {
  let timeout
  const deadline = new Promise((_, reject) => {
    timeout = setTimeout(
      () => reject(new ServiceError('Worker', `update exceeded ${milliseconds} ms`)),
      milliseconds
    )
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timeout))
}

async function serveAsset(env, token, fetchImpl) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    return json({ ok: false, error: 'not configured' }, 503)
  }
  const value = await verifyAssetToken(
    token,
    env.ASSET_SIGNING_SECRET || env.TELEGRAM_BOT_TOKEN
  )
  if (!value) {
    return json({ ok: false, error: 'invalid or expired asset token' }, 403)
  }

  const upstream = await fetchWithTimeout(
    fetchImpl,
    telegramFileUrl(env.TELEGRAM_BOT_TOKEN, value.path),
    { redirect: 'follow' },
    12_000,
    'Telegram file download'
  )
  if (!upstream.ok || !upstream.body) {
    throw new ServiceError('Telegram file download', `HTTP ${upstream.status}`, {
      status: upstream.status,
    })
  }
  const remaining = Math.max(
    0,
    value.expiresAt - Math.floor(Date.now() / 1000)
  )
  const headers = new Headers({
    'Content-Type':
      upstream.headers.get('content-type') || 'application/octet-stream',
    'Cache-Control': `public, max-age=${remaining}, immutable`,
    'X-Content-Type-Options': 'nosniff',
  })
  const contentLength = upstream.headers.get('content-length')
  if (contentLength) headers.set('Content-Length', contentLength)
  return new Response(upstream.body, {
    headers,
  })
}

export function createWorker(options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch
  return {
    async fetch(request, env, executionContext) {
      const url = new URL(request.url)

      if (request.method === 'GET' && url.pathname === '/health') {
        return json({
          ok: true,
          service: 'say-sticker-bot',
          configured: requiredConfiguration(env).length === 0,
        })
      }

      if (request.method === 'GET' && url.pathname.startsWith('/asset/')) {
        try {
          return await serveAsset(
            env,
            decodeURIComponent(url.pathname.slice('/asset/'.length)),
            fetchImpl
          )
        } catch (error) {
          console.error('asset proxy failed', errorSummary(error))
          return json({ ok: false, error: 'asset unavailable' }, 502)
        }
      }

      if (url.pathname !== '/webhook') {
        return json({ ok: false, error: 'not found' }, 404)
      }
      if (request.method !== 'POST') {
        return new Response('Method not allowed\n', {
          status: 405,
          headers: { Allow: 'POST' },
        })
      }

      const missing = requiredConfiguration(env)
      if (missing.length) {
        console.error('missing worker configuration', { missing })
        return json({ ok: false, error: 'worker is not configured' }, 503)
      }
      const suppliedSecret =
        request.headers.get('X-Telegram-Bot-Api-Secret-Token') || ''
      if (!constantTimeEqual(suppliedSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
        return json({ ok: false, error: 'unauthorized' }, 401)
      }

      const declaredLength = Number(request.headers.get('content-length'))
      if (Number.isFinite(declaredLength) && declaredLength > 1_000_000) {
        return json({ ok: false, error: 'request too large' }, 413)
      }

      let update
      try {
        update = await request.json()
      } catch {
        return json({ ok: false, error: 'invalid JSON' }, 400)
      }
      if (!Number.isSafeInteger(update?.update_id)) {
        return json({ ok: false, error: 'invalid Telegram update' }, 400)
      }

      const context = {
        env,
        fetch: fetchImpl,
        telegram: new TelegramApi(env.TELEGRAM_BOT_TOKEN, { fetch: fetchImpl }),
        store: new QuoteStore(env.DB),
        botId: botIdFromToken(env.TELEGRAM_BOT_TOKEN),
        botUsername: (env.BOT_USERNAME || '').replace(/^@/, ''),
        publicBaseUrl: env.PUBLIC_BASE_URL || url.origin,
      }
      const task = withDeadline(handleUpdate(update, context), 25_000)
        .catch(error => console.error('update failed', errorSummary(error)))

      if (executionContext?.waitUntil) executionContext.waitUntil(task)
      else await task
      return json({ ok: true })
    },
  }
}

export default createWorker()
