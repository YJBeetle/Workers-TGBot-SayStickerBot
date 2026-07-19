import assert from 'node:assert/strict'
import test from 'node:test'

import { createWorker } from '../src/index.js'
import { FakeD1 } from './fake-d1.js'

const ENV = {
  TELEGRAM_BOT_TOKEN: '123456:test-token',
  TELEGRAM_WEBHOOK_SECRET: 'webhook-secret',
  BOT_USERNAME: 'SayStkBot',
}

function telegramResponse(result) {
  return Response.json({ ok: true, result })
}

function telegramError(description, errorCode = 400) {
  return Response.json(
    { ok: false, error_code: errorCode, description },
    { status: errorCode }
  )
}

function webpResponse() {
  return new Response(
    new TextEncoder().encode('RIFF\u0004\u0000\u0000\u0000WEBPdata'),
    { headers: { 'Content-Type': 'image/webp' } }
  )
}

async function runWebhook(fetchImpl, database, update) {
  const tasks = []
  const worker = createWorker({ fetch: fetchImpl })
  const response = await worker.fetch(
    new Request('https://bot.example/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': ENV.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify(update),
    }),
    { ...ENV, DB: database },
    { waitUntil(task) { tasks.push(task) } }
  )
  await Promise.all(tasks)
  return response
}

test('webhook rejects requests without the Telegram secret', async () => {
  const worker = createWorker({ fetch: async () => assert.fail('unexpected fetch') })
  const response = await worker.fetch(
    new Request('https://bot.example/webhook', {
      method: 'POST',
      body: JSON.stringify({ update_id: 1 }),
    }),
    { ...ENV, DB: new FakeD1() },
    {}
  )
  assert.equal(response.status, 401)
})

test('a forwarded message is rendered, stored in D1, and sent as a sticker', async () => {
  const database = new FakeD1()
  let generatorUrl
  let createdSet
  let sentSticker
  let getSetCalls = 0
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input)
    if (url.hostname === 'sticker-generator.liyin.workers.dev') {
      generatorUrl = url
      return webpResponse()
    }
    const method = url.pathname.split('/').pop()
    if (method === 'getUserProfilePhotos') {
      return telegramResponse({
        photos: [[{
          file_id: 'photo-id',
          file_unique_id: 'photo-unique',
          width: 512,
          height: 512,
        }]],
      })
    }
    if (method === 'getFile') {
      return telegramResponse({ file_path: 'photos/avatar.jpg' })
    }
    if (method === 'uploadStickerFile') {
      assert.ok(init.body instanceof FormData)
      return telegramResponse({
        file_id: 'uploaded-id',
        file_unique_id: 'uploaded-unique',
      })
    }
    if (method === 'getStickerSet') {
      getSetCalls += 1
      if (getSetCalls === 1) {
        return telegramError('Bad Request: STICKERSET_INVALID')
      }
      return telegramResponse({
        name: 'Say_quoted_user_by_SayStkBot',
        stickers: [{
          file_id: 'sticker-id',
          file_unique_id: 'uploaded-unique',
        }],
      })
    }
    if (method === 'createNewStickerSet') {
      createdSet = JSON.parse(init.body)
      return telegramResponse(true)
    }
    if (method === 'sendChatAction') return telegramResponse(true)
    if (method === 'sendSticker') {
      sentSticker = JSON.parse(init.body)
      return telegramResponse(true)
    }
    assert.fail(`unexpected request: ${url}`)
  }

  const response = await runWebhook(fetchImpl, database, {
    update_id: 100,
    message: {
      message_id: 1,
      from: { id: 99, first_name: 'Owner', username: 'owner_user' },
      chat: { id: 99, type: 'private' },
      text: '历史名言',
      forward_origin: {
        type: 'user',
        sender_user: {
          id: 42,
          first_name: 'Quoted',
          last_name: 'User',
          username: 'Quoted_User',
        },
      },
    },
  })

  assert.equal(response.status, 200)
  assert.equal(database.messages.length, 1)
  assert.equal(database.messages[0].from_user_id, 42)
  assert.equal(database.messages[0].content, '历史名言')
  assert.equal(database.messages[0].file_id, 'sticker-id')
  assert.equal(createdSet.name, 'Say_quoted_user_by_SayStkBot')
  assert.equal(createdSet.title, 'Say @Quoted_User')
  assert.equal(sentSticker.sticker, 'sticker-id')
  assert.equal(generatorUrl.searchParams.get('name'), 'Quoted User')
  assert.equal(generatorUrl.searchParams.get('message'), '历史名言')
  assert.match(generatorUrl.searchParams.get('imgUrl'), /^https:\/\/bot\.example\/asset\//)
  assert.equal(
    generatorUrl.searchParams.get('imgUrl').includes(ENV.TELEGRAM_BOT_TOKEN),
    false
  )
})

test('inline query returns the latest matching D1 sticker rows', async () => {
  const database = new FakeD1([
    {
      id: 7,
      from_user_id: 42,
      from_username: 'Alice',
      content: 'hello there',
      file_id: 'cached-sticker',
    },
  ])
  let answer
  const fetchImpl = async (input, init = {}) => {
    const method = new URL(input).pathname.split('/').pop()
    if (method === 'answerInlineQuery') {
      answer = JSON.parse(init.body)
      return telegramResponse(true)
    }
    assert.fail(`unexpected request: ${input}`)
  }

  await runWebhook(fetchImpl, database, {
    update_id: 101,
    inline_query: {
      id: 'query-id',
      from: { id: 99, first_name: 'Owner' },
      query: '@alice hello',
      offset: '',
    },
  })
  assert.equal(answer.results.length, 1)
  assert.equal(answer.results[0].id, '7')
  assert.equal(answer.results[0].sticker_file_id, 'cached-sticker')
})
