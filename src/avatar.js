import { createAssetToken } from './crypto.js'
import { PublicError, ServiceError } from './errors.js'
import { fetchWithTimeout, readLimitedText } from './http.js'

export function displayName(user) {
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ')
  return name || user.username || `user${user.id}`
}

function decodeHtmlAttribute(value) {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
}

function publicAvatarUrl(html) {
  const imageTag = html.match(/<img\b[^>]*class=["'][^"']*tgme_page_photo_image[^"']*["'][^>]*>/i)?.[0]
  const source = imageTag?.match(/\bsrc=["']([^"']+)["']/i)?.[1]
  if (!source) return null

  const decoded = decodeHtmlAttribute(source)
  try {
    const url = new URL(decoded)
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

async function avatarForPublicUsername(user, context) {
  const username = user.username
  const response = await fetchWithTimeout(
    context.fetch,
    `https://t.me/${encodeURIComponent(username)}`,
    {
      headers: {
        'User-Agent': 'SayStickerBot/2.0 (+https://github.com/YJBeetle/SayStickerBot)',
        Accept: 'text/html',
      },
      redirect: 'follow',
    },
    8_000,
    'Telegram public profile'
  )
  if (!response.ok) {
    throw new PublicError(`无法读取 @${username} 的公开资料。`)
  }

  const html = await readLimitedText(response, 1_000_000, 'Telegram public profile')
  const imageUrl = publicAvatarUrl(html)
  if (!imageUrl) {
    throw new PublicError(`没有找到 @${username} 的公开头像。`)
  }

  return {
    imageUrl,
    displayName: displayName(user),
    packUsername: username.toLowerCase(),
    packTitle: `Say @${username}`,
  }
}

export async function avatarForUser(user, context) {
  if (!Number.isSafeInteger(user?.id)) {
    throw new PublicError('无法确认被转发消息的发送者。')
  }
  if (user.id === context.botId) {
    throw new PublicError('哼～ (┙>∧<)┙彡 ┻━┻')
  }

  const photos = await context.telegram.getUserProfilePhotos(user.id)
  const firstPhoto = photos?.photos?.[0]
  if (!Array.isArray(firstPhoto) || firstPhoto.length === 0) {
    if (user.username) return avatarForPublicUsername(user, context)
    throw new PublicError('他没有头像 (◞‸◟)')
  }

  const largestPhoto = firstPhoto[firstPhoto.length - 1]
  const file = await context.telegram.getFile(largestPhoto.file_id)
  if (!file?.file_path) {
    throw new ServiceError('Telegram', 'getFile returned no file_path')
  }

  const token = await createAssetToken(
    file.file_path,
    context.env.ASSET_SIGNING_SECRET || context.env.TELEGRAM_BOT_TOKEN
  )
  return {
    imageUrl: new URL(`/asset/${token}`, context.publicBaseUrl).href,
    displayName: displayName(user),
    packUsername: (user.username || `user${user.id}`).toLowerCase(),
    packTitle: user.username ? `Say @${user.username}` : 'Say',
  }
}
