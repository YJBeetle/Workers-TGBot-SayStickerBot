import assert from 'node:assert/strict'
import test from 'node:test'

import { avatarForUser } from '../src/avatar.js'

test('falls back to the public t.me avatar when Bot API has no photos', async () => {
  const publicImageUrl = 'https://cdn.example/avatar.jpg'
  let requestedUrl
  const avatar = await avatarForUser(
    {
      id: 42,
      first_name: 'Quoted',
      last_name: 'User',
      username: 'Quoted_User',
    },
    {
      botId: 100,
      telegram: {
        getUserProfilePhotos: async () => ({ total_count: 0, photos: [] }),
      },
      fetch: async input => {
        requestedUrl = String(input)
        return new Response(
          `<img class="tgme_page_photo_image" src="${publicImageUrl}">`,
          { headers: { 'Content-Type': 'text/html' } }
        )
      },
    }
  )

  assert.equal(requestedUrl, 'https://t.me/Quoted_User')
  assert.equal(avatar.imageUrl, publicImageUrl)
  assert.equal(avatar.displayName, 'Quoted User')
  assert.equal(avatar.packUsername, 'quoted_user')
  assert.equal(avatar.packTitle, 'Say @Quoted_User')
})

test('keeps the original no-avatar error when the user has no public username', async () => {
  await assert.rejects(
    avatarForUser(
      { id: 42, first_name: 'Private' },
      {
        botId: 100,
        telegram: {
          getUserProfilePhotos: async () => ({ total_count: 0, photos: [] }),
        },
        fetch: async () => assert.fail('unexpected public profile request'),
      }
    ),
    /他没有头像/
  )
})
