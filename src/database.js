function resultsOf(result) {
  return Array.isArray(result?.results) ? result.results : []
}

export class QuoteStore {
  constructor(database) {
    if (!database) throw new Error('D1 binding DB is required')
    this.database = database
  }

  async isOptedOut(userId) {
    const row = await this.database.prepare(
      'SELECT opted_out FROM user_options WHERE from_user_id = ?'
    ).bind(userId).first()
    return row?.opted_out === 1
  }

  async optOut(userId) {
    await this.database.prepare(`
      INSERT INTO user_options (from_user_id, opted_out, updated_at)
      VALUES (?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      ON CONFLICT (from_user_id) DO UPDATE SET
        opted_out = 1,
        updated_at = excluded.updated_at
    `).bind(userId).run()
  }

  findDuplicate(userId, content) {
    return this.database.prepare(`
      SELECT id, from_user_id, from_username, content, file_id
      FROM messages
      WHERE from_user_id = ? AND content = ?
      ORDER BY id DESC
      LIMIT 1
    `).bind(userId, content).first()
  }

  async add({ userId, username, content, fileId }) {
    await this.database.prepare(`
      INSERT INTO messages (from_user_id, from_username, content, file_id)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (from_user_id, content) DO UPDATE SET
        from_username = excluded.from_username
    `).bind(userId, username || '', content, fileId).run()
    return this.findDuplicate(userId, content)
  }

  async updateFileId(id, fileId) {
    await this.database.prepare(
      'UPDATE messages SET file_id = ? WHERE id = ?'
    ).bind(fileId, id).run()
  }

  findById(id) {
    return this.database.prepare(`
      SELECT id, from_user_id, from_username, content, file_id
      FROM messages
      WHERE id = ?
    `).bind(id).first()
  }

  async listByUserId(userId) {
    const result = await this.database.prepare(`
      SELECT id, from_user_id, from_username, content, file_id
      FROM messages
      WHERE from_user_id = ?
      ORDER BY id ASC
    `).bind(userId).all()
    return resultsOf(result)
  }

  async listByUsername(username) {
    const result = await this.database.prepare(`
      SELECT id, from_user_id, from_username, content, file_id
      FROM messages
      WHERE from_username = ? COLLATE NOCASE
      ORDER BY id ASC
    `).bind(username.replace(/^@/, '')).all()
    return resultsOf(result)
  }

  async remove(id) {
    await this.database.prepare('DELETE FROM messages WHERE id = ?').bind(id).run()
  }

  async removeByUserId(userId) {
    await this.database.prepare(
      'DELETE FROM messages WHERE from_user_id = ?'
    ).bind(userId).run()
  }

  async searchInline(rawQuery) {
    const query = rawQuery.trim()
    let statement
    if (query.startsWith('@')) {
      const body = query.slice(1)
      const separator = body.search(/\s/)
      if (separator < 0) {
        statement = this.database.prepare(`
          SELECT id, file_id
          FROM messages
          WHERE from_username LIKE ? COLLATE NOCASE
          ORDER BY id DESC
          LIMIT 20
        `).bind(`%${body}%`)
      } else {
        const username = body.slice(0, separator)
        const content = body.slice(separator).trimStart()
        statement = this.database.prepare(`
          SELECT id, file_id
          FROM messages
          WHERE from_username = ? COLLATE NOCASE
            AND content LIKE ? COLLATE NOCASE
          ORDER BY id DESC
          LIMIT 20
        `).bind(username, `%${content}%`)
      }
    } else {
      statement = this.database.prepare(`
        SELECT id, file_id
        FROM messages
        WHERE content LIKE ? COLLATE NOCASE
        ORDER BY id DESC
        LIMIT 20
      `).bind(`%${query}%`)
    }
    return resultsOf(await statement.all())
  }
}
