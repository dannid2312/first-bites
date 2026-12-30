import { HttpError, json } from "./http.js";

const TEXTURES = ["Puree", "Mince", "Finger Food"];
const GROUPS = ["Protein", "Vege", "Fruit", "Carbo", "Dairy", "Seasoning"];
const MEAL_SLOTS = ["Breakfast", "Morning Snack", "Lunch", "Afternoon Snack", "Dinner"];
const ACCEPTANCES = ["Liked", "Neutral", "Refused", "Allergy"];

// ---------- Cleaning and validation ----------

const text = (value, max = 200) => String(value ?? "").trim().slice(0, max);

const titleCase = value =>
  value.replace(/\S+/g, word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());

function oneOf(options, value, fallback) {
  const cleaned = titleCase(text(value));
  return options.includes(cleaned) ? cleaned : fallback;
}

function componentName(value) {
  const name = titleCase(text(value, 60));
  return name === "Cows Milk" ? "Cow's Milk" : name;
}

const componentList = value =>
  Array.isArray(value) ? [...new Set(value.slice(0, 100).map(componentName).filter(Boolean))] : [];

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function required(value, message) {
  if (!value) throw new HttpError(400, message);
  return value;
}

function requiredDate(value, message) {
  const date = text(value, 10);
  if (!isDate(date)) throw new HttpError(400, message);
  return date;
}

function weight(value) {
  const kg = Number.parseFloat(value);
  return Number.isFinite(kg) && kg > 0 && kg < 100 ? kg : null;
}

function dayProgress(value) {
  const day = Math.trunc(Number(value));
  return day >= 1 && day <= 3 ? day : 1;
}

function cleanLog(data) {
  return {
    meal_date: requiredDate(data.meal_date, "Choose a valid meal date."),
    meal_time: required(oneOf(MEAL_SLOTS, data.meal_time, ""), "Choose a meal slot."),
    menu_name: required(text(data.menu_name), "Menu name is required."),
    texture: oneOf(TEXTURES, data.texture, "Puree"),
    components: componentList(data.components),
    portion: required(text(data.portion, 40), "Choose how much was eaten."),
    reaction: text(data.reaction, 40) || "Safe",
    notes: text(data.notes, 1000),
  };
}

function cleanIngredient(data) {
  return {
    ingredient_name: required(componentName(data.ingredient_name), "Ingredient name is required."),
    category: required(oneOf(GROUPS, data.category, ""), "Choose a category."),
    start_date: requiredDate(data.start_date, "Choose a valid start date."),
    day_progress: dayProgress(data.day_progress ?? 1),
    acceptance: oneOf(ACCEPTANCES, data.acceptance, "Neutral"),
    reaction_notes: text(data.reaction_notes, 1000),
  };
}

function cleanFutureMenu(data) {
  return {
    menu_title: required(text(data.menu_title), "Menu title is required."),
    texture: oneOf(TEXTURES, data.texture, "Mince"),
    components: componentList(data.components),
  };
}

function cleanComponent(data) {
  return {
    group_name: required(oneOf(GROUPS, data.group_name, ""), "Choose a component group."),
    component_name: required(componentName(data.component_name), "Component name is required."),
  };
}

// ---------- Queries shared by the list and export routes ----------

const withComponents = ({ components_json, ...row }) => ({
  ...row,
  components: JSON.parse(components_json),
});

const profileRow = (db, user) =>
  db
    .prepare("SELECT name, birth_date, weight_kg, notes FROM baby_profile WHERE user_id = ?")
    .bind(user.id)
    .first();

async function logRows(db, user) {
  const { results } = await db
    .prepare(
      `SELECT id, meal_date, meal_time, menu_name, texture, components_json, portion, reaction, notes, created_at
       FROM meal_logs WHERE user_id = ?
       ORDER BY meal_date DESC,
         CASE meal_time WHEN 'Breakfast' THEN 1 WHEN 'Morning Snack' THEN 2 WHEN 'Lunch' THEN 3
           WHEN 'Afternoon Snack' THEN 4 WHEN 'Dinner' THEN 5 ELSE 0 END DESC,
         id DESC`
    )
    .bind(user.id)
    .all();
  return results.map(withComponents);
}

async function futureMenuRows(db, user) {
  const { results } = await db
    .prepare(
      `SELECT id, menu_title, texture, components_json, created_at
       FROM future_menus WHERE user_id = ? ORDER BY id DESC`
    )
    .bind(user.id)
    .all();
  return results.map(withComponents);
}

async function componentRows(db, user) {
  const { results } = await db
    .prepare("SELECT id, group_name, component_name, created_at FROM custom_components WHERE user_id = ? ORDER BY id")
    .bind(user.id)
    .all();
  return results;
}

// The 3-day tracker is gone, but its saved entries stay in backups.
async function ingredientRows(db, user) {
  const { results } = await db
    .prepare(
      `SELECT id, ingredient_name, category, start_date, day_progress, acceptance, reaction_notes
       FROM ingredient_tracker WHERE user_id = ? ORDER BY start_date DESC, id DESC`
    )
    .bind(user.id)
    .all();
  return results;
}

async function deleteOwned(db, table, id, user, notFound) {
  const { meta } = await db.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).bind(id, user.id).run();
  if (!meta.changes) throw new HttpError(404, notFound);
}

// ---------- Profile ----------

export async function getProfile({ db, user }) {
  return json(await profileRow(db, user));
}

export async function saveProfile({ db, user, body }) {
  const data = await body();
  const name = text(data.name, 80) || "Little One";
  const birthDate = requiredDate(data.birth_date, "Choose a valid birth date.");
  await db
    .prepare("UPDATE baby_profile SET name = ?, birth_date = ?, weight_kg = ? WHERE user_id = ?")
    .bind(name, birthDate, weight(data.weight_kg), user.id)
    .run();
  return json({ status: "ok", message: `Profile saved for ${name}.` });
}

// ---------- Meal logs ----------

export async function listLogs({ db, user }) {
  return json(await logRows(db, user));
}

export async function addLog({ db, user, body }) {
  const log = cleanLog(await body());
  await db
    .prepare(
      `INSERT INTO meal_logs
       (user_id, meal_date, meal_time, menu_name, texture, components_json, portion, reaction, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      user.id, log.meal_date, log.meal_time, log.menu_name, log.texture,
      JSON.stringify(log.components), log.portion, log.reaction, log.notes, new Date().toISOString()
    )
    .run();
  return json({ status: "ok", message: `Meal "${log.menu_name}" saved.` }, 201);
}

export async function updateLog({ db, user, id, body }) {
  const log = cleanLog(await body());
  const { meta } = await db
    .prepare(
      `UPDATE meal_logs
       SET meal_date = ?, meal_time = ?, menu_name = ?, texture = ?,
           components_json = ?, portion = ?, reaction = ?, notes = ?
       WHERE id = ? AND user_id = ?`
    )
    .bind(
      log.meal_date, log.meal_time, log.menu_name, log.texture,
      JSON.stringify(log.components), log.portion, log.reaction, log.notes, id, user.id
    )
    .run();
  if (!meta.changes) throw new HttpError(404, "Meal log not found.");
  return json({ status: "updated", message: `Meal "${log.menu_name}" updated.` });
}

export async function deleteLog({ db, user, id }) {
  await deleteOwned(db, "meal_logs", id, user, "Meal log not found.");
  return json({ status: "deleted", message: "Meal log deleted." });
}

// ---------- Future menus ----------

export async function listFutureMenus({ db, user }) {
  return json(await futureMenuRows(db, user));
}

export async function addFutureMenu({ db, user, body }) {
  const menu = cleanFutureMenu(await body());
  const { meta } = await db
    .prepare(
      `INSERT OR IGNORE INTO future_menus (user_id, menu_title, texture, components_json, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(user.id, menu.menu_title, menu.texture, JSON.stringify(menu.components), new Date().toISOString())
    .run();
  const outcome = meta.changes ? "added" : "already exists";
  return json({ status: "ok", message: `Future menu "${menu.menu_title}" ${outcome}.` }, 201);
}

export async function deleteFutureMenu({ db, user, id }) {
  await deleteOwned(db, "future_menus", id, user, "Future menu not found.");
  return json({ status: "deleted", message: "Future menu removed." });
}

// ---------- Custom components ----------

export async function listComponents({ db, user }) {
  return json(await componentRows(db, user));
}

export async function addComponent({ db, user, body }) {
  const component = cleanComponent(await body());
  await db
    .prepare(
      `INSERT OR IGNORE INTO custom_components (user_id, group_name, component_name, created_at)
       VALUES (?, ?, ?, ?)`
    )
    .bind(user.id, component.group_name, component.component_name, new Date().toISOString())
    .run();
  return json(
    { status: "ok", ...component, message: `Component "${component.component_name}" added under ${component.group_name}.` },
    201
  );
}

// ---------- Backup and restore ----------

export async function exportAll({ db, user }) {
  const data = {
    exported_at: new Date().toISOString(),
    profile: await profileRow(db, user),
    logs: await logRows(db, user),
    ingredients: await ingredientRows(db, user),
    future_menus: await futureMenuRows(db, user),
    custom_components: await componentRows(db, user),
  };
  return json(data, 200, {
    "Content-Disposition": `attachment; filename="first-bites-backup-${data.exported_at.slice(0, 10)}.json"`,
  });
}

// Accepts a backup from this app or from the original Flask version. Rows that
// are already in the journal are skipped, so importing twice is harmless.
export async function importAll({ db, user, body }) {
  const data = await body();
  const sections = ["logs", "ingredients", "future_menus", "custom_components"];
  if (!sections.some(name => Array.isArray(data[name]))) {
    throw new HttpError(400, "That file isn't a First Bites backup.");
  }

  const now = new Date().toISOString();
  const rows = (name, clean) =>
    (Array.isArray(data[name]) ? data[name] : []).map((row, i) => {
      try {
        const { components, ...rest } = clean(row ?? {});
        const created_at = text(row.created_at, 40) || now;
        return { ...rest, created_at, ...(components && { components_json: JSON.stringify(components) }) };
      } catch (err) {
        if (err instanceof HttpError) {
          throw new HttpError(400, `Nothing was imported. Entry ${i + 1} in "${name}": ${err.message}`);
        }
        throw err;
      }
    });

  // One statement per table keeps large backups within the free query limits.
  const insert = (table, columns, sameRow, values) => {
    const picked = columns.map(c => `value ->> '$.${c}' AS ${c}`).join(", ");
    const same = sameRow.map(c => `t.${c} = src.${c}`).join(" AND ");
    return db
      .prepare(
        `INSERT INTO ${table} (user_id, ${columns.join(", ")})
         SELECT ?1, ${columns.map(c => `src.${c}`).join(", ")}
         FROM (SELECT ${picked}, key AS position FROM json_each(?2)) AS src
         WHERE NOT EXISTS (SELECT 1 FROM ${table} AS t WHERE t.user_id = ?1 AND ${same})
         ORDER BY src.position
         ON CONFLICT DO NOTHING`
      )
      .bind(user.id, JSON.stringify(values));
  };

  const statements = [
    insert(
      "meal_logs",
      ["meal_date", "meal_time", "menu_name", "texture", "components_json", "portion", "reaction", "notes", "created_at"],
      ["meal_date", "meal_time", "menu_name", "created_at"],
      rows("logs", cleanLog)
    ),
    insert(
      "ingredient_tracker",
      ["ingredient_name", "category", "start_date", "day_progress", "acceptance", "reaction_notes"],
      ["ingredient_name", "start_date"],
      rows("ingredients", cleanIngredient)
    ),
    insert(
      "future_menus",
      ["menu_title", "texture", "components_json", "created_at"],
      ["menu_title"],
      rows("future_menus", cleanFutureMenu)
    ),
    insert(
      "custom_components",
      ["group_name", "component_name", "created_at"],
      ["component_name"],
      rows("custom_components", cleanComponent)
    ),
  ];

  // Only fill in the profile while it is still blank.
  const birthDate = text(data.profile?.birth_date, 10);
  if (isDate(birthDate)) {
    statements.push(
      db
        .prepare("UPDATE baby_profile SET name = ?, birth_date = ?, weight_kg = ? WHERE user_id = ? AND birth_date = ''")
        .bind(text(data.profile.name, 80) || "Little One", birthDate, weight(data.profile.weight_kg), user.id)
    );
  }

  const [logs] = await db.batch(statements);
  const count = logs.meta.changes;
  return json({ status: "ok", message: `Backup imported: ${count} new meal${count === 1 ? "" : "s"}.` });
}
