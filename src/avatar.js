import { createAssetToken } from './crypto.js'
import { PublicError, ServiceError } from './errors.js'

export function displayName(user) {
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ')
  return name || user.username || `user${user.id}`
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
