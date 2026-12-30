// Tables are created on first use, so a fresh deploy needs no migration step.
// users.email holds the login name, which can be a username or an email address.
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS attempts (
    key TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS attempts_key ON attempts (key, at)`,
  `CREATE TABLE IF NOT EXISTS baby_profile (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'Little One',
    birth_date TEXT NOT NULL DEFAULT '',
    weight_kg REAL,
    notes TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS meal_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    meal_date TEXT NOT NULL,
    meal_time TEXT NOT NULL,
    menu_name TEXT NOT NULL,
    texture TEXT NOT NULL,
    components_json TEXT NOT NULL,
    portion TEXT NOT NULL,
    reaction TEXT NOT NULL DEFAULT 'Safe',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS meal_logs_user ON meal_logs (user_id, meal_date)`,
  `CREATE TABLE IF NOT EXISTS ingredient_tracker (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ingredient_name TEXT NOT NULL,
    category TEXT NOT NULL,
    start_date TEXT NOT NULL,
    day_progress INTEGER NOT NULL DEFAULT 1,
    acceptance TEXT NOT NULL DEFAULT 'Neutral',
    reaction_notes TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS ingredient_tracker_user ON ingredient_tracker (user_id)`,
  `CREATE TABLE IF NOT EXISTS future_menus (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    menu_title TEXT NOT NULL,
    texture TEXT NOT NULL DEFAULT 'Mince',
    components_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    UNIQUE (user_id, menu_title)
  )`,
  `CREATE TABLE IF NOT EXISTS custom_components (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_name TEXT NOT NULL,
    component_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, component_name)
  )`,
];

let ready = false;

export async function ensureSchema(db) {
  if (ready) return;
  await db.batch(STATEMENTS.map(sql => db.prepare(sql)));
  ready = true;
}
