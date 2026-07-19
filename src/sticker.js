import { PublicError, ServiceError } from './errors.js'
import { generateSticker } from './generator.js'
import { TelegramError } from './telegram.js'

const MAX_STICKERS_PER_SET = 120
const MAX_SET_VOLUMES = 20
const packLocks = new Map()
const botIdentityPromises = new WeakMap()

function normalizedBotUsername(value) {
  return value.replace(/^@/, '')
}

export function stickerSetName(packUsername, volume, botUsername) {
  const suffix = volume > 1 ? `_${volume}` : ''
  return `Say_${packUsername.toLowerCase()}${suffix}_by_${normalizedBotUsername(botUsername)}`
}

function stickerSetTitle(title, volume) {
  const value = volume > 1 ? `${title} ${volume}` : title
  return value.slice(0, 64)
}

async function botUsername(context) {
  if (context.botUsername) return context.botUsername
  if (!botIdentityPromises.has(context.telegram)) {
    botIdentityPromises.set(context.telegram, context.telegram.getMe())
  }
  const bot = await botIdentityPromises.get(context.telegram)
  const username = bot?.username?.replace(/^@/, '')
  if (!username || !/^[a-z0-9_]{5,32}$/i.test(username)) {
    throw new ServiceError('Telegram', 'getMe returned an invalid bot username')
  }
  return username
}

function errorText(error) {
  return `${error?.description || ''} ${error?.message || ''}`.toLowerCase()
}

function isMissingSet(error) {
  const text = errorText(error)
  return error instanceof TelegramError && error.code === 400 && (
    text.includes('stickerset_invalid') ||
    text.includes('sticker set not found') ||
    text.includes('sticker set name is invalid')
  )
}

function isOccupiedSetName(error) {
  const text = errorText(error)
  return error instanceof TelegramError && error.code === 400 && (
    text.includes('name is already occupied') ||
    text.includes('stickerset_name_occupied')
  )
}

function isFullSet(error) {
  const text = errorText(error)
  return error instanceof TelegramError && error.code === 400 && (
    text.includes('stickers_too_much') ||
    text.includes('sticker set is full') ||
    text.includes('stickerset is full')
  )
}

function matchingSticker(set, uploaded) {
  return set?.stickers?.find(
    sticker => sticker.file_unique_id === uploaded.file_unique_id
  )
}

async function withPackLock(key, operation) {
  const previous = packLocks.get(key) ?? Promise.resolve()
  const current = previous.catch(() => {}).then(operation)
  packLocks.set(key, current)
  try {
    return await current
  } finally {
    if (packLocks.get(key) === current) packLocks.delete(key)
  }
}

async function getStickerSetOrNull(name, telegram) {
  try {
    return await telegram.getStickerSet(name)
  } catch (error) {
    if (isMissingSet(error)) return null
    throw error
  }
}

async function addUploadedSticker(uploaded, avatar, ownerId, context) {
  const username = await botUsername(context)
  for (let volume = 1; volume <= MAX_SET_VOLUMES; volume += 1) {
    const name = stickerSetName(
      avatar.packUsername,
      volume,
      username
    )
    let set = await getStickerSetOrNull(name, context.telegram)

    const existing = matchingSticker(set, uploaded)
    if (existing) return { fileId: existing.file_id, packName: name }
    if ((set?.stickers?.length ?? 0) >= MAX_STICKERS_PER_SET) continue

    try {
      if (set) {
        await context.telegram.addStickerToSet(ownerId, name, uploaded.file_id)
      } else {
        await context.telegram.createNewStickerSet(
          ownerId,
          name,
          stickerSetTitle(avatar.packTitle, volume),
          uploaded.file_id
        )
      }
    } catch (error) {
      if (isFullSet(error)) continue
      if (!set && isOccupiedSetName(error)) {
        set = await getStickerSetOrNull(name, context.telegram)
        if (!set) throw error
        if ((set.stickers?.length ?? 0) >= MAX_STICKERS_PER_SET) continue
        await context.telegram.addStickerToSet(ownerId, name, uploaded.file_id)
      } else {
        throw error
      }
    }
    const refreshed = await context.telegram.getStickerSet(name)
    const sticker = matchingSticker(refreshed, uploaded) ?? refreshed.stickers?.at(-1)
    if (!sticker?.file_id) {
      throw new ServiceError('Telegram', 'sticker set update returned no sticker file')
    }
    return {
      fileId: sticker.file_id,
      packName: name,
    }
  }
  throw new PublicError('这个用户的历史贴图包已经全部装满。')
}

export async function createSticker(avatar, content, ownerId, context) {
  if (!Number.isSafeInteger(ownerId)) {
    throw new PublicError('无法确认贴纸文件的所有者。')
  }
  const bytes = await generateSticker(
    avatar.imageUrl,
    avatar.displayName,
    content,
    context.env,
    { fetch: context.fetch }
  )
  const uploaded = await context.telegram.uploadStickerFile(ownerId, bytes)
  if (!uploaded?.file_id || !uploaded?.file_unique_id) {
    throw new ServiceError('Telegram', 'sticker upload returned incomplete file data')
  }

  return withPackLock(avatar.packUsername, () => (
    addUploadedSticker(uploaded, avatar, ownerId, context)
  ))
}
