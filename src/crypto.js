const encoder = new TextEncoder()
const decoder = new TextDecoder()

function bytesToBase64Url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function base64UrlToBytes(value) {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=')
  const binary = atob(padded)
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

async function hmac(value, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value))
  return new Uint8Array(signature)
}

export function constantTimeEqual(left, right) {
  const leftBytes = encoder.encode(left)
  const rightBytes = encoder.encode(right)
  const length = Math.max(leftBytes.length, rightBytes.length)
  let mismatch = leftBytes.length ^ rightBytes.length
  for (let index = 0; index < length; index += 1) {
    mismatch |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0)
  }
  return mismatch === 0
}

export async function createAssetToken(filePath, secret, options = {}) {
  const now = options.now ?? Date.now()
  const expiresAt = Math.floor(now / 1000) + (options.ttlSeconds ?? 300)
  const payload = bytesToBase64Url(
    encoder.encode(JSON.stringify({ path: filePath, expiresAt }))
  )
  const signature = bytesToBase64Url(await hmac(payload, secret))
  return `${payload}.${signature}`
}

export async function verifyAssetToken(token, secret, options = {}) {
  const separator = token.lastIndexOf('.')
  if (separator <= 0) return null
  const payload = token.slice(0, separator)
  const suppliedSignature = token.slice(separator + 1)
  const expectedSignature = bytesToBase64Url(await hmac(payload, secret))
  if (!constantTimeEqual(suppliedSignature, expectedSignature)) return null

  let value
  try {
    value = JSON.parse(decoder.decode(base64UrlToBytes(payload)))
  } catch {
    return null
  }

  const now = Math.floor((options.now ?? Date.now()) / 1000)
  if (
    !value ||
    typeof value.path !== 'string' ||
    !Number.isSafeInteger(value.expiresAt) ||
    value.expiresAt < now ||
    value.expiresAt > now + 900 ||
    value.path.includes('..') ||
    value.path.startsWith('/')
  ) {
    return null
  }
  return value
}

export function telegramFileUrl(botToken, filePath) {
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
  return `https://api.telegram.org/file/bot${botToken}/${encodedPath}`
}
