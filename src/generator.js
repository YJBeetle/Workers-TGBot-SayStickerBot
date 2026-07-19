import { PublicError, ServiceError } from './errors.js'
import { fetchWithTimeout, readLimitedBytes, readLimitedText } from './http.js'

const DEFAULT_GENERATOR_URL = 'https://sticker-generator.liyin.workers.dev/'
const DEFAULT_TEMPLATE_URL =
  'https://stickergeneratortemplate.pages.dev/SaySticker/SaySticker.json'
const MAX_STATIC_STICKER_BYTES = 512 * 1024

function isWebP(bytes) {
  if (bytes.byteLength < 12) return false
  const text = new TextDecoder('ascii').decode(bytes.subarray(0, 12))
  return text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP'
}

export function stickerGeneratorUrl(avatarUrl, name, message, env) {
  const url = new URL(env.STICKER_GENERATOR_URL || DEFAULT_GENERATOR_URL)
  url.searchParams.set('format', 'webp')
  url.searchParams.set(
    'template',
    env.SAY_STICKER_TEMPLATE_URL || DEFAULT_TEMPLATE_URL
  )
  url.searchParams.set('imgUrl', avatarUrl)
  url.searchParams.set('name', name)
  url.searchParams.set('message', message)
  return url
}

export async function generateSticker(avatarUrl, name, message, env, options = {}) {
  const response = await fetchWithTimeout(
    options.fetch ?? globalThis.fetch,
    stickerGeneratorUrl(avatarUrl, name, message, env),
    { headers: { Accept: 'image/webp' } },
    20_000,
    'StickerGenerator'
  )
  if (!response.ok) {
    let detail = ''
    try {
      detail = (
        await readLimitedText(response, 4_096, 'StickerGenerator')
      ).slice(0, 300)
    } catch {
      detail = 'error response was too large'
    }
    throw new ServiceError(
      'StickerGenerator',
      `HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
      { status: response.status }
    )
  }
  const bytes = await readLimitedBytes(
    response,
    MAX_STATIC_STICKER_BYTES,
    'StickerGenerator'
  )
  if (!isWebP(bytes)) {
    throw new PublicError('贴纸生成器返回的文件不是有效 WebP。')
  }
  return bytes
}
