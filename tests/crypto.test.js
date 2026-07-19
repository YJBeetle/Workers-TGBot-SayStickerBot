import assert from 'node:assert/strict'
import test from 'node:test'

import {
  constantTimeEqual,
  createAssetToken,
  telegramFileUrl,
  verifyAssetToken,
} from '../src/crypto.js'

test('signed asset tokens round-trip and expire', async () => {
  const now = Date.UTC(2026, 6, 19)
  const token = await createAssetToken('photos/avatar.jpg', 'secret', {
    now,
    ttlSeconds: 60,
  })
  assert.deepEqual(await verifyAssetToken(token, 'secret', { now: now + 30_000 }), {
    path: 'photos/avatar.jpg',
    expiresAt: Math.floor(now / 1000) + 60,
  })
  assert.equal(await verifyAssetToken(token, 'wrong', { now }), null)
  assert.equal(await verifyAssetToken(token, 'secret', { now: now + 61_000 }), null)
})

test('constant-time strings and Telegram file paths are handled safely', () => {
  assert.equal(constantTimeEqual('same', 'same'), true)
  assert.equal(constantTimeEqual('same', 'different'), false)
  assert.equal(
    telegramFileUrl('token', 'photos/a b.jpg'),
    'https://api.telegram.org/file/bottoken/photos/a%20b.jpg'
  )
})
