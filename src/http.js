import { ServiceError } from './errors.js'

export async function fetchWithTimeout(
  fetchImpl,
  url,
  init = {},
  timeoutMs = 12_000,
  service = 'HTTP'
) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort('timeout'), timeoutMs)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } catch (error) {
    if (controller.signal.aborted) {
      throw new ServiceError(service, `request timed out after ${timeoutMs} ms`, {
        cause: error,
      })
    }
    throw new ServiceError(service, 'network request failed', { cause: error })
  } finally {
    clearTimeout(timeout)
  }
}

export async function readLimitedBytes(response, maximumBytes, service) {
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new ServiceError(service, `response exceeds ${maximumBytes} bytes`, {
      status: response.status,
    })
  }

  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > maximumBytes) {
      await reader.cancel('response too large')
      throw new ServiceError(service, `response exceeds ${maximumBytes} bytes`, {
        status: response.status,
      })
    }
    chunks.push(value)
  }

  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export async function readLimitedText(response, maximumBytes, service) {
  const bytes = await readLimitedBytes(response, maximumBytes, service)
  return new TextDecoder().decode(bytes)
}
