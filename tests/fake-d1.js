function normalized(sql) {
  return sql.replace(/\s+/g, ' ').trim().toLowerCase()
}

function containsCaseInsensitive(value, pattern) {
  const key = pattern.replace(/^%|%$/g, '').toLowerCase()
  return value.toLowerCase().includes(key)
}

class FakeStatement {
  constructor(database, sql) {
    this.database = database
    this.sql = normalized(sql)
    this.values = []
  }

  bind(...values) {
    this.values = values
    return this
  }

  async first() {
    if (this.sql.includes('from user_options')) {
      const optedOut = this.database.options.get(this.values[0])
      return optedOut === undefined ? null : { opted_out: optedOut }
    }
    if (
      this.sql.includes('from_user_id = ? and content = ?') &&
      this.sql.includes('from messages')
    ) {
      const [userId, content] = this.values
      return [...this.database.messages]
        .reverse()
        .find(row => row.from_user_id === userId && row.content === content) ?? null
    }
    if (this.sql.includes('from messages') && this.sql.includes('where id = ?')) {
      return this.database.messages.find(row => row.id === this.values[0]) ?? null
    }
    throw new Error(`unsupported first SQL: ${this.sql}`)
  }

  async all() {
    let rows
    if (
      this.sql.includes('where from_user_id = ?') &&
      !this.sql.includes('content = ?')
    ) {
      rows = this.database.messages
        .filter(row => row.from_user_id === this.values[0])
        .sort((left, right) => left.id - right.id)
    } else if (this.sql.includes('where from_username = ? collate nocase')) {
      const [username, contentPattern] = this.values
      rows = this.database.messages.filter(row => (
        row.from_username.toLowerCase() === username.toLowerCase() &&
        (
          contentPattern === undefined ||
          containsCaseInsensitive(row.content, contentPattern)
        )
      ))
    } else if (this.sql.includes('where from_username like ?')) {
      rows = this.database.messages.filter(row => (
        containsCaseInsensitive(row.from_username, this.values[0])
      ))
    } else if (this.sql.includes('where content like ?')) {
      rows = this.database.messages.filter(row => (
        containsCaseInsensitive(row.content, this.values[0])
      ))
    } else {
      throw new Error(`unsupported all SQL: ${this.sql}`)
    }
    const descending = this.sql.includes('order by id desc')
    rows = [...rows].sort((left, right) => (
      descending ? right.id - left.id : left.id - right.id
    ))
    if (this.sql.includes('limit 20')) rows = rows.slice(0, 20)
    return { results: rows.map(row => ({ ...row })) }
  }

  async run() {
    if (this.sql.startsWith('insert into user_options')) {
      this.database.options.set(this.values[0], 1)
      return { success: true }
    }
    if (this.sql.startsWith('insert into messages')) {
      const [userId, username, content, fileId] = this.values
      const existing = this.database.messages.find(row => (
        row.from_user_id === userId && row.content === content
      ))
      if (existing) {
        existing.from_username = username
      } else {
        this.database.messages.push({
          id: this.database.nextId++,
          from_user_id: userId,
          from_username: username,
          content,
          file_id: fileId,
        })
      }
      return { success: true }
    }
    if (this.sql.startsWith('update messages set file_id')) {
      const [fileId, id] = this.values
      const row = this.database.messages.find(message => message.id === id)
      if (row) row.file_id = fileId
      return { success: true }
    }
    if (this.sql.startsWith('delete from messages where id = ?')) {
      const index = this.database.messages.findIndex(row => row.id === this.values[0])
      if (index >= 0) this.database.messages.splice(index, 1)
      return { success: true }
    }
    if (this.sql.startsWith('delete from messages where from_user_id = ?')) {
      this.database.messages = this.database.messages.filter(
        row => row.from_user_id !== this.values[0]
      )
      return { success: true }
    }
    throw new Error(`unsupported run SQL: ${this.sql}`)
  }
}

export class FakeD1 {
  constructor(messages = []) {
    this.messages = messages.map(row => ({ ...row }))
    this.options = new Map()
    this.nextId = Math.max(0, ...messages.map(row => row.id)) + 1
  }

  prepare(sql) {
    return new FakeStatement(this, sql)
  }
}
