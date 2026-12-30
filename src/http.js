const MAX_BODY_BYTES = 1_000_000;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers });
}

export async function readJson(request) {
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, "That file is too large (1 MB maximum).");

  // Count bytes while reading, because Content-Length can be missing.
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "That file is too large (1 MB maximum).");
    chunks.push(chunk);
  }

  let data;
  try {
    data = JSON.parse(await new Blob(chunks).text());
  } catch {
    throw new HttpError(400, "That isn't valid JSON.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpError(400, "Unexpected data format.");
  }
  return data;
}
