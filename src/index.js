import { ensureSchema } from "./schema.js";
import { changePassword, login, logout, register, sessionUser } from "./auth.js";
import * as journal from "./journal.js";
import { HttpError, json, readJson } from "./http.js";

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

// Every route here needs a signed-in user. `id` comes from the URL.
const JOURNAL_ROUTES = {
  "GET /api/me": ({ user }) => json({ username: user.username }),
  "POST /api/password": changePassword,
  "GET /api/profile": journal.getProfile,
  "POST /api/profile": journal.saveProfile,
  "GET /api/logs": journal.listLogs,
  "POST /api/logs": journal.addLog,
  "PUT /api/logs/:id": journal.updateLog,
  "DELETE /api/logs/:id": journal.deleteLog,
  "GET /api/future-menus": journal.listFutureMenus,
  "POST /api/future-menus": journal.addFutureMenu,
  "DELETE /api/future-menus/:id": journal.deleteFutureMenu,
  "GET /api/components": journal.listComponents,
  "POST /api/components": journal.addComponent,
  "GET /api/export": journal.exportAll,
  "POST /api/import": journal.importAll,
};

const ACCOUNT_ROUTES = {
  "POST /api/register": register,
  "POST /api/login": login,
  "POST /api/logout": logout,
};

async function handleApi(request, env, url) {
  // Cookies are SameSite=Lax; this also rejects writes started by other sites.
  if (request.method !== "GET") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) throw new HttpError(403, "Cross-site request blocked.");
  }

  const match = url.pathname.match(/^(\/api\/[a-z-]+)(?:\/(\d+))?$/);
  if (!match) throw new HttpError(404, "Not found.");
  const id = match[2] ? Number(match[2]) : null;
  const key = `${request.method} ${match[1]}${id === null ? "" : "/:id"}`;
  const ctx = { request, env, url, db: env.DB, id, body: () => readJson(request) };

  if (Object.hasOwn(ACCOUNT_ROUTES, key)) return ACCOUNT_ROUTES[key](ctx);

  ctx.user = await sessionUser(request, env.DB);
  if (!ctx.user) throw new HttpError(401, "Please sign in.");
  if (!Object.hasOwn(JOURNAL_ROUTES, key)) throw new HttpError(404, "Not found.");
  return JOURNAL_ROUTES[key](ctx);
}

async function handlePage(request, env, url) {
  const user = await sessionUser(request, env.DB);
  if (url.pathname === "/" && user) return redirect("/journal");
  if (url.pathname === "/journal" && !user) return redirect("/");
  return env.ASSETS.fetch(request);
}

function redirect(location, status = 302) {
  return new Response(null, { status, headers: { Location: location } });
}

async function route(request, env, url) {
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol === "http:" && !isLocal) {
    return redirect(`https://${url.host}${url.pathname}${url.search}`, 301);
  }

  const isApi = url.pathname.startsWith("/api/");
  if (!isApi && url.pathname !== "/" && url.pathname !== "/journal") {
    return env.ASSETS.fetch(request);
  }

  await ensureSchema(env.DB);
  if (!isApi) return handlePage(request, env, url);

  try {
    return await handleApi(request, env, url);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(JSON.stringify({ path: url.pathname, error: String(err?.stack || err) }));
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}

export default {
  async fetch(request, env) {
    const response = await route(request, env, new URL(request.url));
    const secured = new Response(response.body, response);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) secured.headers.set(name, value);
    return secured;
  },
};
