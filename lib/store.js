import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "./db.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.join(ROOT, "..", "data", "seed.json");
const ENTITIES_PATH = path.join(ROOT, "..", "data", "entities.json");

const REASONS = [
  "pmb",
  "mill",
  "virtual_office",
  "same_phone",
  "still_operating",
  "i_was_there",
];

export const VOTE_WINDOWS = [
  { id: "all", label: "Overall" },
  { id: "month", label: "This month" },
  { id: "week", label: "This week" },
];

const ANON = "Anonymous";
const NAME_MAX = 32;
const CHUNK = 80;

export const REASON_LABELS = {
  pmb: "PMB / mailbox box",
  mill: "Mill — many entities, thin footprint",
  virtual_office: "Virtual office",
  same_phone: "Same phone across entities",
  still_operating: "Still operating",
  i_was_there: "I was there",
};

export function cleanVoterName(raw) {
  const s = String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX);
  return s || ANON;
}

function publicVote(e) {
  return {
    kind: e.kind === "ok" ? "ok" : "sketchy",
    name: e.name || ANON,
    created_at: e.created_at,
  };
}

export function windowStart(name, now = new Date()) {
  if (name === "week") {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d;
  }
  if (name === "month") {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }
  return null;
}

function packVotedPin(pin, t) {
  const sketchy = Number(t.sketchy || 0);
  const ok = Number(t.ok || 0);
  return {
    ...pin,
    sketchy_count: sketchy,
    ok_count: ok,
    vote_count: sketchy,
    net: sketchy - ok,
  };
}

function sortVoted(rows, limit = 10) {
  return [...rows]
    .filter((p) => p && (p.sketchy_count > 0 || p.ok_count > 0))
    .sort(
      (a, b) =>
        b.net - a.net || b.sketchy_count - a.sketchy_count || b.ok_count - a.ok_count,
    )
    .slice(0, limit);
}

function metroOf(pin) {
  return `${(pin.city || "").trim().toLowerCase()}|${(pin.state || "").trim().toUpperCase()}`;
}

export function rankScore(pin, flagCount = 0) {
  return (
    (pin.systems?.length || 0) * 100000 +
    (pin.n_types || 0) * 1000 +
    (pin.n_ein || 0) +
    flagCount * 10
  );
}

export function topTen(pins, flagCounts) {
  const sorted = [...pins]
    .filter((p) => !p.tower)
    .sort(
      (a, b) =>
        rankScore(b, flagCounts.get(b.id) || 0) -
        rankScore(a, flagCounts.get(a.id) || 0),
    );
  const seen = new Set();
  const out = [];
  for (const p of sorted) {
    const m = metroOf(p);
    if (!m || m === "|" || seen.has(m)) continue;
    seen.add(m);
    out.push(p);
    if (out.length >= 10) break;
  }
  return out;
}

function asSystems(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function asJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

function rowToPin(r) {
  return {
    id: r.id,
    colocator: r.colocator,
    lat: Number(r.lat),
    lon: Number(r.lon),
    street: r.street,
    city: r.city,
    state: r.state,
    zip: r.zip,
    brand: r.brand,
    systems: asSystems(r.systems),
    n_addresses: r.n_addresses,
    n_ein: r.n_ein,
    n_types: r.n_types,
    tower: r.tower,
    notes: r.notes,
    fun_url: r.fun_url,
    source: r.source,
  };
}

function loadSeedFile() {
  return JSON.parse(fs.readFileSync(SEED_PATH, "utf8"));
}

function loadEntitiesFile() {
  if (!fs.existsSync(ENTITIES_PATH)) return {};
  return JSON.parse(fs.readFileSync(ENTITIES_PATH, "utf8"));
}

async function insertPinChunk(pins) {
  if (!pins.length) return;
  const values = [];
  const params = [];
  let n = 1;
  for (const p of pins) {
    values.push(
      `($${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++}::jsonb,$${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++})`,
    );
    params.push(
      p.id,
      p.colocator,
      p.lat,
      p.lon,
      p.street,
      p.city,
      p.state,
      p.zip,
      p.brand || "",
      JSON.stringify(p.systems || []),
      p.n_addresses,
      p.n_ein,
      p.n_types,
      Boolean(p.tower),
      p.notes || "",
      p.fun_url || "",
      p.source || "",
    );
  }
  await sql(
    `insert into pins
      (id, colocator, lat, lon, street, city, state, zip, brand, systems,
       n_addresses, n_ein, n_types, tower, notes, fun_url, source)
     values ${values.join(",")}
     on conflict (id) do update set
       colocator = excluded.colocator, lat = excluded.lat, lon = excluded.lon,
       street = excluded.street, city = excluded.city, state = excluded.state,
       zip = excluded.zip, brand = excluded.brand, systems = excluded.systems,
       n_addresses = excluded.n_addresses, n_ein = excluded.n_ein,
       n_types = excluded.n_types, tower = excluded.tower, notes = excluded.notes,
       fun_url = excluded.fun_url, source = excluded.source`,
    params,
  );
}

async function insertEntityChunk(rows) {
  if (!rows.length) return;
  const values = [];
  const params = [];
  let n = 1;
  for (const row of rows) {
    values.push(`($${n++},$${n++}::jsonb)`);
    params.push(row.id, JSON.stringify(row.data));
  }
  await sql(
    `insert into entities (pin_id, data) values ${values.join(",")}
     on conflict (pin_id) do update set data = excluded.data`,
    params,
  );
}

let entityFile;

function entityFromFile(id) {
  if (!fs.existsSync(ENTITIES_PATH)) return {};
  entityFile ??= JSON.parse(fs.readFileSync(ENTITIES_PATH, "utf8"));
  return entityFile[id] || {};
}

async function seedPinsAndMeta() {
  const seed = loadSeedFile();
  for (let i = 0; i < seed.pins.length; i += CHUNK) {
    await insertPinChunk(seed.pins.slice(i, i + CHUNK));
  }
  await sql(
    `insert into meta (k, v) values ('as_of', $1), ('disclaimer', $2)
     on conflict (k) do update set v = excluded.v`,
    [seed.as_of, seed.disclaimer],
  );
  return { pins: seed.pins.length, asOf: seed.as_of };
}

async function seedEntities() {
  const entities = loadEntitiesFile();
  const entityRows = [];
  for (const [id, data] of Object.entries(entities)) {
    entityRows.push({ id, data });
  }
  for (let i = 0; i < entityRows.length; i += CHUNK) {
    await insertEntityChunk(entityRows.slice(i, i + CHUNK));
  }
}

export async function loadSeed() {
  const result = await seedPinsAndMeta();
  await seedEntities();
  return result;
}

const cache = globalThis;

export async function ensureReady() {
  if (cache.placeWatchReady) return;
  cache.placeWatchReady = (async () => {
    const rows = await sql("select count(*)::int as c from pins");
    if (!Number(rows[0]?.c)) {
      if (!fs.existsSync(SEED_PATH)) {
        throw new Error("pins table is empty; rebuild so the seed script can run");
      }
      await seedPinsAndMeta();
    }
  })().catch((error) => {
    cache.placeWatchReady = undefined;
    throw error;
  });
  await cache.placeWatchReady;
}

async function meta() {
  const rows = await sql("select k, v from meta");
  const out = { asOf: "", disclaimer: "" };
  for (const row of rows) {
    if (row.k === "as_of") out.asOf = row.v;
    if (row.k === "disclaimer") out.disclaimer = row.v;
  }
  return out;
}

async function tallyMap(since) {
  const params = [];
  let where = "";
  if (since) {
    params.push(since.toISOString());
    where = "where created_at >= $1";
  }
  const rows = await sql(
    `select pin_id,
            count(*) filter (where coalesce(kind, 'sketchy') = 'sketchy')::int as sketchy,
            count(*) filter (where kind = 'ok')::int as ok
     from votes ${where}
     group by pin_id`,
    params,
  );
  return new Map(rows.map((r) => [r.pin_id, { sketchy: r.sketchy, ok: r.ok }]));
}

export async function listPins() {
  await ensureReady();
  const [{ asOf, disclaimer }, pins, tallies] = await Promise.all([
    meta(),
    sql("select * from pins"),
    tallyMap(null),
  ]);
  return {
    asOf,
    disclaimer,
    pins: pins.map((r) =>
      packVotedPin(rowToPin(r), tallies.get(r.id) || { sketchy: 0, ok: 0 }),
    ),
  };
}

export async function getPin(id) {
  await ensureReady();
  const pinRows = await sql("select * from pins where id = $1", [id]);
  if (!pinRows[0]) return null;
  const [flagRows, voteRows, ballot, entityRows] = await Promise.all([
    sql("select * from flags where pin_id = $1 order by created_at desc", [id]),
    sql(
      `select
         count(*) filter (where coalesce(kind, 'sketchy') = 'sketchy')::int as sketchy,
         count(*) filter (where kind = 'ok')::int as ok
       from votes where pin_id = $1`,
      [id],
    ),
    sql(
      `select kind, coalesce(nullif(name, ''), 'Anonymous') as name, created_at
       from votes where pin_id = $1
       order by created_at desc limit 50`,
      [id],
    ),
    sql("select data from entities where pin_id = $1", [id]),
  ]);
  const t = voteRows[0] || { sketchy: 0, ok: 0 };
  return {
    pin: packVotedPin(rowToPin(pinRows[0]), t),
    flags: flagRows,
    votes: ballot.map(publicVote),
    entities: entityRows[0]
      ? asJson(entityRows[0].data, {})
      : entityFromFile(id),
  };
}

export async function addVote(id, kind = "sketchy", name) {
  await ensureReady();
  const exists = await sql("select id from pins where id = $1", [id]);
  if (!exists[0]) return null;
  const k = kind === "ok" ? "ok" : "sketchy";
  await sql(
    "insert into votes (id, pin_id, kind, name, created_at) values ($1,$2,$3,$4,$5)",
    [
      `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      id,
      k,
      cleanVoterName(name),
      new Date().toISOString(),
    ],
  );
  const n = await sql(
    `select
       count(*) filter (where coalesce(kind, 'sketchy') = 'sketchy')::int as sketchy,
       count(*) filter (where kind = 'ok')::int as ok
     from votes where pin_id = $1`,
    [id],
  );
  const t = n[0];
  return { pin_id: id, ...t, vote_count: t.sketchy, net: t.sketchy - t.ok };
}

export async function topVoted(window = "all", limit = 10) {
  await ensureReady();
  const since = windowStart(window);
  const tallies = await tallyMap(since);
  const counts = {};
  const rows = [];
  if (tallies.size) {
    const ids = [...tallies.keys()];
    const pins = await sql(
      `select * from pins where id in (${ids.map((_, i) => `$${i + 1}`).join(",")})`,
      ids,
    );
    const byId = new Map(pins.map((r) => [r.id, rowToPin(r)]));
    for (const [id, t] of tallies) {
      counts[id] = { sketchy: t.sketchy, ok: t.ok, net: t.sketchy - t.ok };
      const pin = byId.get(id);
      if (pin) rows.push(packVotedPin(pin, t));
    }
  }
  return { window, top: sortVoted(rows, limit), counts };
}

export async function boards(limit = 10) {
  const out = {};
  for (const w of VOTE_WINDOWS) {
    out[w.id] = await topVoted(w.id, limit);
  }
  return out;
}

export async function addFlag(id, reason, note) {
  await ensureReady();
  if (!REASONS.includes(reason)) throw new Error("unknown reason");
  const exists = await sql("select id from pins where id = $1", [id]);
  if (!exists[0]) return null;
  const row = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    pin_id: id,
    reason,
    note: String(note || "").slice(0, 500),
    created_at: new Date().toISOString(),
  };
  await sql(
    "insert into flags (id, pin_id, reason, note, created_at) values ($1,$2,$3,$4,$5)",
    [row.id, row.pin_id, row.reason, row.note, row.created_at],
  );
  return row;
}

export async function top() {
  await ensureReady();
  const [pins, flags] = await Promise.all([
    sql("select * from pins where tower is not true"),
    sql("select pin_id, count(*)::int as c from flags group by pin_id"),
  ]);
  const counts = new Map(flags.map((r) => [r.pin_id, r.c]));
  return topTen(pins.map(rowToPin), counts).map((p) => ({
    ...p,
    flag_count: counts.get(p.id) || 0,
  }));
}

export async function reload() {
  await ensureReady();
  return loadSeed();
}
