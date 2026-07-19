import { avatarForUser } from './avatar.js'
import { errorSummary, publicMessageFor, PublicError } from './errors.js'
import { createSticker } from './sticker.js'

const HELP = [
  '这里是贴纸语录机器人。',
  '',
  '将想保存的文字消息转发给我，我会用原发送者的头像、名字和文字生成贴纸。',
  '如果对方的转发隐私设置隐藏了身份，Telegram 不会提供用户信息，因此无法收录。',
  '',
  '• /list — 查看你自己的语录',
  '• /list @username — 按用户名查看语录',
  '• /delete <id> — 删除你自己的指定语录',
  '• 在任意聊天输入 @机器人用户名，可按内容或用户搜索历史贴纸',
  '',
  '转发前请取得原消息发送者的同意或默许。',
].join('\n')

function parseCommand(text = '') {
  const match = text.match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]+))?$/i)
  return match
    ? { name: match[1].toLowerCase(), argument: match[2]?.trim() }
    : null
}

function messageOptions(message) {
  return { messageThreadId: message.message_thread_id }
}

function forwardedUser(message) {
  if (message.forward_origin) {
    if (
      message.forward_origin.type === 'user' &&
      message.forward_origin.sender_user
    ) {
      return message.forward_origin.sender_user
    }
    if (message.forward_origin.type === 'hidden_user') {
      throw new PublicError('该用户的隐私设置不允许转发。')
    }
    return null
  }
  return message.forward_from ?? null
}

function forwardedContent(message) {
  return message.text ?? message.caption ?? ''
}

async function sendLines(chatId, lines, context, options) {
  if (lines.length === 0) {
    await context.telegram.sendMessage(chatId, '没有内容.', options)
    return
  }
  let chunk = ''
  for (const line of lines) {
    if (chunk && chunk.length + line.length + 1 > 3500) {
      await context.telegram.sendMessage(chatId, chunk, options)
      chunk = ''
    }
    chunk += `${chunk ? '\n' : ''}${line}`
  }
  if (chunk) await context.telegram.sendMessage(chatId, chunk, options)
}

async function requireActive(userId, chatId, context, options) {
  if (!(await context.store.isOptedOut(userId))) return true
  await context.telegram.sendMessage(
    chatId,
    '您已经停用此 Bot 的所有能力！',
    options
  )
  return false
}

async function handleList(message, argument, context) {
  const options = messageOptions(message)
  if (!(await requireActive(message.from.id, message.chat.id, context, options))) {
    return
  }
  const rows = argument
    ? await context.store.listByUsername(argument)
    : await context.store.listByUserId(message.from.id)
  await sendLines(
    message.chat.id,
    rows.map(row => `${row.id} ${row.content}`),
    context,
    options
  )
}

async function handleDelete(message, argument, context) {
  const options = messageOptions(message)
  if (!(await requireActive(message.from.id, message.chat.id, context, options))) {
    return
  }
  if (!/^\d+$/.test(argument ?? '')) {
    await context.telegram.sendMessage(
      message.chat.id,
      '语法： /delete id',
      options
    )
    return
  }
  const row = await context.store.findById(Number(argument))
  if (!row || row.from_user_id !== message.from.id) {
    await context.telegram.sendMessage(
      message.chat.id,
      '您只能管理自己的消息',
      options
    )
    return
  }
  await context.store.remove(row.id)
  try {
    await context.telegram.deleteStickerFromSet(row.file_id)
  } catch (error) {
    console.warn('failed to delete sticker after database removal', errorSummary(error))
  }
  await context.telegram.sendMessage(message.chat.id, '已删除', options)
}

async function handleOptOut(message, context) {
  const options = messageOptions(message)
  if (await context.store.isOptedOut(message.from.id)) {
    await context.telegram.sendMessage(
      message.chat.id,
      '已经进行过 OptOut 操作',
      options
    )
    return
  }

  await context.telegram.sendMessage(
    message.chat.id,
    '正在执行 OptOut 操作，请稍后…',
    options
  )
  await context.store.optOut(message.from.id)
  const rows = await context.store.listByUserId(message.from.id)
  await context.store.removeByUserId(message.from.id)
  let failed = 0
  for (const row of rows) {
    try {
      await context.telegram.deleteStickerFromSet(row.file_id)
    } catch (error) {
      failed += 1
      console.warn('opt-out sticker deletion failed', {
        id: row.id,
        error: errorSummary(error),
      })
    }
  }
  const suffix = failed
    ? `；${failed} 张 Telegram 贴纸删除失败，但数据库记录已经清除`
    : ''
  await context.telegram.sendMessage(
    message.chat.id,
    `OptOut 操作完成${suffix}`,
    options
  )
}

async function handleForward(message, target, content, context) {
  const options = messageOptions(message)
  if (await context.store.isOptedOut(message.from.id)) {
    throw new PublicError('您已经停用此 Bot 的所有能力！')
  }
  if (await context.store.isOptedOut(target.id)) {
    throw new PublicError('此用户已停用 Bot 能力！')
  }
  if (!content) throw new PublicError('大概是不支持的内容呢。')

  const duplicate = await context.store.findDuplicate(target.id, content)
  if (duplicate) {
    await context.telegram.sendSticker(message.chat.id, duplicate.file_id, options)
    return
  }

  await context.telegram.sendChatAction(
    message.chat.id,
    'choose_sticker',
    options
  )
  const avatar = await avatarForUser(target, context)
  const sticker = await createSticker(avatar, content, message.from.id, context)
  const row = await context.store.add({
    userId: target.id,
    username: target.username || '',
    content,
    fileId: sticker.fileId,
  })
  await context.telegram.sendSticker(
    message.chat.id,
    row?.file_id ?? sticker.fileId,
    options
  )
}

async function handleMessage(message, context) {
  if (!message?.chat?.id || !message.from?.id) return
  const options = messageOptions(message)

  try {
    const target = forwardedUser(message)
    if (target) {
      await handleForward(message, target, forwardedContent(message), context)
      return
    }
    if (message.forward_origin) {
      throw new PublicError('该转发消息不是来自可识别的用户。')
    }

    const command = parseCommand(message.text)
    if (command?.name === 'start') {
      await context.telegram.sendMessage(
        message.chat.id,
        '欢迎使用贴纸语录机器人。\n如果想要帮助，请发送 /help',
        options
      )
      return
    }
    if (command?.name === 'help') {
      if (await requireActive(message.from.id, message.chat.id, context, options)) {
        await context.telegram.sendMessage(message.chat.id, HELP, options)
      }
      return
    }
    if (command?.name === 'list') {
      await handleList(message, command.argument, context)
      return
    }
    if (command?.name === 'delete') {
      await handleDelete(message, command.argument, context)
      return
    }
    if (command?.name === 'optout_yes_i_know_this_is_one_way_action') {
      await handleOptOut(message, context)
      return
    }
    if (message.chat.type === 'private') {
      await context.telegram.sendMessage(
        message.chat.id,
        '如果想要什么帮助的话请给我发 /help',
        options
      )
    }
  } catch (error) {
    console.error('message update failed', errorSummary(error))
    try {
      await context.telegram.sendMessage(
        message.chat.id,
        publicMessageFor(error),
        options
      )
    } catch (sendError) {
      console.error('failed to send error message', errorSummary(sendError))
    }
  }
}

async function handleInlineQuery(query, context) {
  if (!query?.id || !query.from?.id) return
  try {
    if (await context.store.isOptedOut(query.from.id)) {
      await context.telegram.answerInlineQuery(query.id, [], {
        cacheTime: 0,
        isPersonal: true,
      })
      return
    }
    const rows = await context.store.searchInline(query.query ?? '')
    const results = rows.map(row => ({
      type: 'sticker',
      id: String(row.id),
      sticker_file_id: row.file_id,
    }))
    await context.telegram.answerInlineQuery(query.id, results, {
      cacheTime: 60,
      isPersonal: false,
    })
  } catch (error) {
    console.error('inline query failed', errorSummary(error))
    try {
      await context.telegram.answerInlineQuery(query.id, [], {
        cacheTime: 0,
        isPersonal: true,
      })
    } catch (answerError) {
      console.error('failed to answer inline query', errorSummary(answerError))
    }
  }
}

export async function handleUpdate(update, context) {
  if (update.message) return handleMessage(update.message, context)
  if (update.inline_query) return handleInlineQuery(update.inline_query, context)
}

export { HELP, forwardedUser, parseCommand }
