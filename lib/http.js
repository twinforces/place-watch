export function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

export function fail(err, fallback = 500) {
  const message = String(err?.message || err);
  const status = message === "unknown reason" ? 400 : fallback;
  return json({ error: message }, status);
}
