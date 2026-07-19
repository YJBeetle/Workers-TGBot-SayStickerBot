CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_user_id INTEGER NOT NULL,
    from_username TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    file_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (from_user_id, content)
);

CREATE INDEX messages_from_user_id_id
    ON messages (from_user_id, id);

CREATE INDEX messages_from_username_id
    ON messages (from_username COLLATE NOCASE, id);

CREATE TABLE user_options (
    from_user_id INTEGER PRIMARY KEY,
    opted_out INTEGER NOT NULL DEFAULT 0 CHECK (opted_out IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
