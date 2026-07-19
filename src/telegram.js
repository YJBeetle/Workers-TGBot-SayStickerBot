import { ServiceError } from './errors.js'
import { fetchWithTimeout } from './http.js'

const TELEGRAM_API_ROOT = 'https://api.telegram.org'

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

export class TelegramError extends ServiceError {
  constructor(method, response, options = {}) {
    super('Telegram', `${method}: ${response.description ?? 'request failed'}`, {
      ...options,
      code: response.error_code,
      retryAfter: response.parameters?.retry_after,
    })
    this.method = method
    this.description = response.description ?? ''
  }
}

export class TelegramApi {
  constructor(token, options = {}) {
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN is required')
    this.token = token
    this.fetch = options.fetch ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? 12_000
  }

  async call(method, parameters = {}, options = {}) {
    const url = `${TELEGRAM_API_ROOT}/bot${this.token}/${method}`
    const isMultipart = parameters instanceof FormData
    const init = {
      method: 'POST',
      body: isMultipart ? parameters : JSON.stringify(parameters),
      headers: isMultipart ? undefined : { 'Content-Type': 'application/json' },
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await fetchWithTimeout(
        this.fetch,
        url,
        init,
        options.timeoutMs ?? this.timeoutMs,
        'Telegram'
      )
      let result
      try {
        result = await response.json()
      } catch (error) {
        throw new ServiceError('Telegram', `${method}: invalid JSON response`, {
          status: response.status,
          cause: error,
        })
      }
      if (response.ok && result.ok) return result.result

      const telegramError = new TelegramError(method, result, {
        status: response.status,
      })
      if (
        attempt === 0 &&
        telegramError.code === 429 &&
        telegramError.retryAfter <= 2
      ) {
        await sleep(telegramError.retryAfter * 1000)
        continue
      }
      throw telegramError
    }
    throw new ServiceError('Telegram', `${method}: retry budget exhausted`)
  }

  getMe() {
    return this.call('getMe')
  }

  getUserProfilePhotos(userId) {
    return this.call('getUserProfilePhotos', {
      user_id: userId,
      offset: 0,
      limit: 1,
    })
  }

  getFile(fileId) {
    return this.call('getFile', { file_id: fileId })
  }

  sendChatAction(chatId, action, options = {}) {
    return this.call('sendChatAction', {
      chat_id: chatId,
      action,
      ...(options.messageThreadId
        ? { message_thread_id: options.messageThreadId }
        : {}),
    })
  }

  sendMessage(chatId, text, options = {}) {
    return this.call('sendMessage', {
      chat_id: chatId,
      text,
      ...(options.messageThreadId
        ? { message_thread_id: options.messageThreadId }
        : {}),
    })
  }

  sendSticker(chatId, fileId, options = {}) {
    return this.call('sendSticker', {
      chat_id: chatId,
      sticker: fileId,
      emoji: '💬',
      ...(options.messageThreadId
        ? { message_thread_id: options.messageThreadId }
        : {}),
    })
  }

  uploadStickerFile(ownerId, bytes) {
    const form = new FormData()
    form.set('user_id', String(ownerId))
    form.set('sticker_format', 'static')
    form.set('sticker', new Blob([bytes], { type: 'image/webp' }), 'say-sticker.webp')
    return this.call('uploadStickerFile', form, { timeoutMs: 20_000 })
  }

  getStickerSet(name) {
    return this.call('getStickerSet', { name })
  }

  createNewStickerSet(ownerId, name, title, fileId) {
    return this.call('createNewStickerSet', {
      user_id: ownerId,
      name,
      title,
      sticker_type: 'regular',
      stickers: [this.inputSticker(fileId)],
    }, { timeoutMs: 20_000 })
  }

  addStickerToSet(ownerId, name, fileId) {
    return this.call('addStickerToSet', {
      user_id: ownerId,
      name,
      sticker: this.inputSticker(fileId),
    }, { timeoutMs: 20_000 })
  }

  deleteStickerFromSet(fileId) {
    return this.call('deleteStickerFromSet', { sticker: fileId })
  }

  inputSticker(fileId) {
    return {
      sticker: fileId,
      format: 'static',
      emoji_list: ['💬'],
      keywords: ['say', 'quote'],
    }
  }

  answerInlineQuery(queryId, results, options = {}) {
    return this.call('answerInlineQuery', {
      inline_query_id: queryId,
      results,
      cache_time: options.cacheTime ?? 60,
      is_personal: options.isPersonal ?? false,
      next_offset: '',
    })
  }
}
