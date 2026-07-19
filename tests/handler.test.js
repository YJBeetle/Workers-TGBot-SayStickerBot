import assert from 'node:assert/strict'
import test from 'node:test'

import { forwardedUser, parseCommand } from '../src/handler.js'

test('commands accept BotFather suffixes and arguments', () => {
  assert.deepEqual(parseCommand('/list@SayStkBot @Alice'), {
    name: 'list',
    argument: '@Alice',
  })
  assert.deepEqual(parseCommand('/delete 42'), {
    name: 'delete',
    argument: '42',
  })
  assert.equal(parseCommand('plain text'), null)
})

test('modern and legacy forwarded users are recognized', () => {
  const user = { id: 42, first_name: 'Alice' }
  assert.equal(forwardedUser({
    forward_origin: { type: 'user', sender_user: user },
  }), user)
  assert.equal(forwardedUser({ forward_from: user }), user)
  assert.throws(
    () => forwardedUser({ forward_origin: { type: 'hidden_user' } }),
    /隐私设置/
  )
})
