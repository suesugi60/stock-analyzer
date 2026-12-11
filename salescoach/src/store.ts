// Durable Object 内蔵 SQLite の薄いラッパ。スキーマの作成もここで行う。

type Row = Record<string, SqlStorageValue>;

export class Store {
  constructor(private readonly storage: DurableObjectStorage) {
    this.migrate();
  }

  all<T extends Row = Row>(query: string, ...args: SqlStorageValue[]): T[] {
    return this.storage.sql.exec<T>(query, ...args).toArray();
  }

  one<T extends Row = Row>(query: string, ...args: SqlStorageValue[]): T | null {
    return this.all<T>(query, ...args)[0] ?? null;
  }

  run(query: string, ...args: SqlStorageValue[]): void {
    this.storage.sql.exec(query, ...args);
  }

  // 直前の INSERT で付いた id
  lastId(): number {
    return Number(this.one<{ id: number }>('SELECT last_insert_rowid() AS id')!.id);
  }

  atomic<T>(fn: () => T): T {
    return this.storage.transactionSync(fn);
  }

  private migrate(): void {
    this.run('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const row = this.one<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'");
    const version = row ? Number(row.value) : 0;
    if (version < 1) {
      this.atomic(() => {
        for (const sql of SCHEMA_V1) this.run(sql);
        this.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '1')");
      });
    }
  }
}

const SCHEMA_V1 = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    industry TEXT NOT NULL DEFAULT 'insurance',
    labels_json TEXT,
    use_close2 INTEGER NOT NULL DEFAULT 1,
    hints_json TEXT,
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
  `CREATE TABLE IF NOT EXISTS invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    user_id INTEGER,
    created_by INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    accepted_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    referrer TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    income TEXT NOT NULL DEFAULT '',
    age TEXT NOT NULL DEFAULT '',
    memo TEXT NOT NULL DEFAULT '',
    next_action TEXT NOT NULL DEFAULT '',
    met_at TEXT,
    is_target INTEGER NOT NULL DEFAULT 0,
    target_at TEXT,
    approach_planned INTEGER NOT NULL DEFAULT 0,
    approach_at TEXT,
    meeting_at TEXT,
    close_at TEXT,
    close2_at TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS customers_user ON customers (user_id, archived)`,
  `CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS activities_user ON activities (user_id, date)`,
  `CREATE TABLE IF NOT EXISTS targets (
    user_id INTEGER NOT NULL,
    month TEXT NOT NULL,
    key TEXT NOT NULL,
    value INTEGER NOT NULL,
    PRIMARY KEY (user_id, month, key)
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    due_date TEXT,
    done_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tasks_user ON tasks (user_id)`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    consultant_id INTEGER NOT NULL,
    member_id INTEGER NOT NULL,
    reviewed_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS reviews_member ON reviews (member_id, reviewed_at)`,
  `CREATE TABLE IF NOT EXISTS login_attempts (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT
  )`,
];
