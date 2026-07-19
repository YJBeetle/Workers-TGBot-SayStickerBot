import assert from 'node:assert/strict'
import test from 'node:test'

import { QuoteStore } from '../src/database.js'
import { FakeD1 } from './fake-d1.js'

const FIXTURES = [
  {
    id: 2,
    from_user_id: 10,
    from_username: 'Alice',
    content: 'Hello world',
    file_id: 'sticker-2',
  },
  {
    id: 3,
    from_user_id: 11,
    from_username: 'Bob',
    content: 'world peace',
    file_id: 'sticker-3',
  },
  {
    id: 4,
    from_user_id: 10,
    from_username: 'Alice',
    content: 'Goodbye',
    file_id: 'sticker-4',
  },
]

test('inline queries preserve the legacy content and username syntax', async () => {
  const store = new QuoteStore(new FakeD1(FIXTURES))

  assert.deepEqual(
    (await store.searchInline('world')).map(row => row.id),
    [3, 2]
  )
  assert.deepEqual(
    (await store.searchInline('@ali')).map(row => row.id),
    [4, 2]
  )
  assert.deepEqual(
    (await store.searchInline('@alice hello')).map(row => row.id),
    [2]
  )
  assert.deepEqual(
    (await store.searchInline('')).map(row => row.id),
    [4, 3, 2]
  )
})

test('quotes remain unique by quoted user and exact content', async () => {
  const database = new FakeD1()
  const store = new QuoteStore(database)
  await store.add({
    userId: 10,
    username: 'Alice',
    content: 'same text',
    fileId: 'first',
  })
  await store.add({
    userId: 10,
    username: 'AliceNew',
    content: 'same text',
    fileId: 'second',
  })
  assert.equal(database.messages.length, 1)
  assert.equal(database.messages[0].file_id, 'first')
  assert.equal(database.messages[0].from_username, 'AliceNew')
})
