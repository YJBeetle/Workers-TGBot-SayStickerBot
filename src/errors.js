export class PublicError extends Error {
  constructor(message, options = {}) {
    super(message, options)
    this.name = 'PublicError'
    this.publicMessage = message
  }
}

export class ServiceError extends Error {
  constructor(service, message, options = {}) {
    super(`${service}: ${message}`, options)
    this.name = 'ServiceError'
    this.service = service
    this.status = options.status
    this.code = options.code
    this.retryAfter = options.retryAfter
  }
}

export function publicMessageFor(error) {
  if (error instanceof PublicError) return error.publicMessage
  if (error instanceof ServiceError && error.service === 'Telegram') {
    if (error.code === 429) return 'Telegram 请求太频繁，请稍后再试。'
    if (error.code === 403) return '机器人没有权限完成这个操作，请先私聊机器人。'
  }
  return '生成贴纸时遇到临时错误，请稍后再试。'
}

export function errorSummary(error) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      service: error.service,
      status: error.status,
      code: error.code,
    }
  }
  return { message: String(error) }
}
