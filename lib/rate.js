const WINDOW_MS = 60 * 60 * 1000;
const LIMITS = { vote: 30, flag: 10 };
const hits = globalThis.__placeWatchRate ?? new Map();
globalThis.__placeWatchRate = hits;

function clientKey(request) {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
  return ip.slice(0, 80);
}

export function allowWrite(request, kind) {
  const limit = LIMITS[kind] || 10;
  const key = `${kind}:${clientKey(request)}`;
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}
