import assert from 'node:assert/strict'
import test from 'node:test'

import { generateSticker, stickerGeneratorUrl } from '../src/generator.js'
import { stickerSetName } from '../src/sticker.js'

function webpBytes() {
  return new TextEncoder().encode('RIFF\u0004\u0000\u0000\u0000WEBPdata')
}

test('generator URL selects the full SaySticker template and all bindings', () => {
  const url = stickerGeneratorUrl(
    'https://example.com/avatar.jpg',
    'Alice',
    'Hello',
    {}
  )
  assert.equal(url.searchParams.get('format'), 'webp')
  assert.equal(
    url.searchParams.get('template'),
    'https://stickergeneratortemplate.pages.dev/SaySticker/SaySticker.json'
  )
  assert.equal(url.searchParams.get('imgUrl'), 'https://example.com/avatar.jpg')
  assert.equal(url.searchParams.get('name'), 'Alice')
  assert.equal(url.searchParams.get('message'), 'Hello')
})

test('generator response must be a WebP', async () => {
  const bytes = await generateSticker('https://a.test/a.jpg', 'A', 'B', {}, {
    fetch: async () => new Response(webpBytes(), {
      headers: { 'Content-Type': 'image/webp' },
    }),
  })
  assert.equal(new TextDecoder().decode(bytes).slice(0, 4), 'RIFF')
  await assert.rejects(
    generateSticker('https://a.test/a.jpg', 'A', 'B', {}, {
      fetch: async () => new Response('bad', {
        headers: { 'Content-Type': 'image/webp' },
      }),
    }),
    /有效 WebP/
  )
})

test('sticker set names remain compatible with C++ and support continuation', () => {
  assert.equal(
    stickerSetName('Some_User', 1, 'SayStkBot'),
    'Say_some_user_by_SayStkBot'
  )
  assert.equal(
    stickerSetName('Some_User', 2, '@SayStkBot'),
    'Say_some_user_2_by_SayStkBot'
  )
})
