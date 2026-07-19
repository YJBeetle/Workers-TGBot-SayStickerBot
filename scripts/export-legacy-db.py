#!/usr/bin/env python3

import argparse
import pathlib
import sqlite3
import sys


def sql_text(value):
    if value is None:
        value = ""
    return "'" + str(value).replace("'", "''") + "'"


def require_messages_schema(connection):
    columns = {
        row[1]
        for row in connection.execute('PRAGMA table_info("messages")')
    }
    required = {"id", "fromUserId", "fromUsername", "content", "fileId"}
    missing = required - columns
    if missing:
        raise RuntimeError(
            "legacy database messages table is missing: "
            + ", ".join(sorted(missing))
        )


def export_sql(connection):
    require_messages_schema(connection)
    for row in connection.execute(
        """
        SELECT id, fromUserId, fromUsername, content, fileId
        FROM messages
        ORDER BY id ASC
        """
    ):
        message_id, user_id, username, content, file_id = row
        yield (
            "INSERT INTO messages "
            "(id, from_user_id, from_username, content, file_id) VALUES "
            f"({int(message_id)}, {int(user_id)}, {sql_text(username)}, "
            f"{sql_text(content)}, {sql_text(file_id)}) "
            "ON CONFLICT (id) DO UPDATE SET "
            "from_user_id = excluded.from_user_id, "
            "from_username = excluded.from_username, "
            "content = excluded.content, "
            "file_id = excluded.file_id;"
        )

    option_tables = {
        row[0]
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }
    if "options" in option_tables:
        for user_id, opted_out in connection.execute(
            'SELECT fromUserId, optout FROM "options" WHERE optout = 1'
        ):
            yield (
                "INSERT INTO user_options (from_user_id, opted_out) "
                f"VALUES ({int(user_id)}, {1 if opted_out else 0}) "
                "ON CONFLICT (from_user_id) DO UPDATE SET opted_out = 1;"
            )

    yield "DELETE FROM sqlite_sequence WHERE name = 'messages';"
    yield (
        "INSERT INTO sqlite_sequence (name, seq) "
        "SELECT 'messages', COALESCE(MAX(id), 0) FROM messages;"
    )


def main():
    parser = argparse.ArgumentParser(
        description="Export the legacy SayStickerBot SQLite database as D1 SQL."
    )
    parser.add_argument("database", type=pathlib.Path)
    parser.add_argument(
        "--output",
        type=pathlib.Path,
        help="write SQL to this file instead of standard output",
    )
    arguments = parser.parse_args()

    source = arguments.database.expanduser().resolve()
    if not source.is_file():
        parser.error(f"database does not exist: {source}")

    connection = sqlite3.connect(f"file:{source}?mode=ro", uri=True)
    try:
        integrity = connection.execute("PRAGMA integrity_check").fetchone()[0]
        if integrity != "ok":
            raise RuntimeError(f"legacy database integrity check failed: {integrity}")
        lines = list(export_sql(connection))
        count = connection.execute("SELECT COUNT(*) FROM messages").fetchone()[0]
    finally:
        connection.close()

    content = "\n".join(lines) + "\n"
    if arguments.output:
        arguments.output.write_text(content, encoding="utf-8")
        destination = str(arguments.output)
    else:
        sys.stdout.write(content)
        destination = "stdout"
    print(f"Exported {count} messages to {destination}.", file=sys.stderr)


if __name__ == "__main__":
    main()
