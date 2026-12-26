import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.join(ROOT, "data", "seed.json");
const FLAGS_PATH = path.join(ROOT, "data", "flags.json");
const VOTES_PATH = path.join(ROOT, "data", "votes.json");
const ENTITIES_PATH = path.join(ROOT, "data", "entities.json");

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

function votesForPin(events, id, limit = 50) {
  return events
    .filter((e) => e.pin_id === id)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || 0)
    .slice(0, limit)
    .map(publicVote);
}

export function windowStart(name, now = new Date()) {
  if (name === "week") {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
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
        b.net - a.net ||
        b.sketchy_count - a.sketchy_count ||
        b.ok_count - a.ok_count
    )
    .slice(0, limit);
}

function loadVoteEvents(raw) {
  if (Array.isArray(raw?.events)) return raw.events;
  const now = new Date().toISOString();
  const events = [];
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  for (const [id, entry] of Object.entries(src)) {
    const t =
      typeof entry === "number"
        ? { sketchy: entry, ok: 0 }
        : {
            sketchy: Number(entry?.sketchy || 0),
            ok: Number(entry?.ok || 0),
          };
    for (let i = 0; i < t.sketchy; i++) {
      events.push({
        id: `legacy-${id}-s-${i}`,
        pin_id: id,
        kind: "sketchy",
        created_at: now,
      });
    }
    for (let i = 0; i < t.ok; i++) {
      events.push({
        id: `legacy-${id}-o-${i}`,
        pin_id: id,
        kind: "ok",
        created_at: now,
      });
    }
  }
  return events;
}

function talliesFromEvents(events, since) {
  const sinceMs = since ? since.getTime() : 0;
  const m = new Map();
  for (const e of events) {
    if (since && Date.parse(e.created_at) < sinceMs) continue;
    const t = m.get(e.pin_id) || { sketchy: 0, ok: 0 };
    if (e.kind === "ok") t.ok += 1;
    else t.sketchy += 1;
    m.set(e.pin_id, t);
  }
  return m;
}

function loadSeedFile() {
  return JSON.parse(fs.readFileSync(SEED_PATH, "utf8"));
}

function loadEntitiesFile() {
  if (!fs.existsSync(ENTITIES_PATH)) return {};
  return JSON.parse(fs.readFileSync(ENTITIES_PATH, "utf8"));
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
        rankScore(a, flagCounts.get(a.id) || 0)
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

class MemoryStore {
  constructor() {
    const seed = loadSeedFile();
    this.asOf = seed.as_of;
    this.disclaimer = seed.disclaimer;
    this.pins = seed.pins;
    this.byId = new Map(this.pins.map((p) => [p.id, p]));
    this.entities = loadEntitiesFile();
    this.flags = fs.existsSync(FLAGS_PATH)
      ? JSON.parse(fs.readFileSync(FLAGS_PATH, "utf8"))
      : [];
    const voteRaw = fs.existsSync(VOTES_PATH)
      ? JSON.parse(fs.readFileSync(VOTES_PATH, "utf8"))
      : {};
    this.voteEvents = loadVoteEvents(voteRaw);
    if (!Array.isArray(voteRaw?.events)) this.persistVotes();
  }

  persistFlags() {
    fs.mkdirSync(path.dirname(FLAGS_PATH), { recursive: true });
    fs.writeFileSync(FLAGS_PATH, JSON.stringify(this.flags, null, 2));
  }

  persistVotes() {
    fs.mkdirSync(path.dirname(VOTES_PATH), { recursive: true });
    fs.writeFileSync(
      VOTES_PATH,
      JSON.stringify({ events: this.voteEvents }, null, 2)
    );
  }

  flagCounts() {
    const m = new Map();
    for (const f of this.flags) m.set(f.pin_id, (m.get(f.pin_id) || 0) + 1);
    return m;
  }

  tally(id, since = null) {
    return (
      talliesFromEvents(this.voteEvents, since).get(id) || {
        sketchy: 0,
        ok: 0,
      }
    );
  }

  withVotes(pin, t) {
    return packVotedPin(pin, t || this.tally(pin.id));
  }

  async listPins() {
    const tallies = talliesFromEvents(this.voteEvents, null);
    return {
      asOf: this.asOf,
      disclaimer: this.disclaimer,
      pins: this.pins.map((p) =>
        this.withVotes(p, tallies.get(p.id) || { sketchy: 0, ok: 0 })
      ),
    };
  }

  async getPin(id) {
    const pin = this.byId.get(id);
    if (!pin) return null;
    const flags = this.flags.filter((f) => f.pin_id === id);
    return {
      pin: this.withVotes(pin),
      flags,
      votes: votesForPin(this.voteEvents, id),
      entities: this.entities[id] || {},
    };
  }

  async addVote(id, kind = "sketchy", name) {
    if (!this.byId.has(id)) return null;
    const k = kind === "ok" ? "ok" : "sketchy";
    this.voteEvents.push({
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      pin_id: id,
      kind: k,
      name: cleanVoterName(name),
      created_at: new Date().toISOString(),
    });
    this.persistVotes();
    const t = this.tally(id);
    return { pin_id: id, ...t, vote_count: t.sketchy, net: t.sketchy - t.ok };
  }

  boardFromTallies(window, tallies, limit = 10) {
    const counts = {};
    const rows = [];
    for (const [id, t] of tallies) {
      counts[id] = { sketchy: t.sketchy, ok: t.ok, net: t.sketchy - t.ok };
      const pin = this.byId.get(id);
      if (pin) rows.push(this.withVotes(pin, t));
    }
    return { window, top: sortVoted(rows, limit), counts };
  }

  async topVoted(window = "all", limit = 10) {
    const since = windowStart(window);
    return this.boardFromTallies(
      window,
      talliesFromEvents(this.voteEvents, since),
      limit
    );
  }

  async boards(limit = 10) {
    const out = {};
    for (const w of VOTE_WINDOWS) {
      out[w.id] = await this.topVoted(w.id, limit);
    }
    return out;
  }

  async addFlag(id, reason, note) {
    if (!this.byId.has(id)) return null;
    if (!REASONS.includes(reason)) throw new Error("unknown reason");
    const row = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      pin_id: id,
      reason,
      note: String(note || "").slice(0, 500),
      created_at: new Date().toISOString(),
    };
    this.flags.push(row);
    this.persistFlags();
    return row;
  }

  async top() {
    const counts = this.flagCounts();
    return topTen(this.pins, counts).map((p) => ({
      ...p,
      flag_count: counts.get(p.id) || 0,
    }));
  }

  async reload() {
    const seed = loadSeedFile();
    this.asOf = seed.as_of;
    this.disclaimer = seed.disclaimer;
    this.pins = seed.pins;
    this.byId = new Map(this.pins.map((p) => [p.id, p]));
    this.entities = loadEntitiesFile();
    return { pins: this.pins.length, asOf: this.asOf };
  }
}

class PostgresStore {
  constructor(url) {
    this.pool = new pg.Pool({ connectionString: url, max: 4 });
    this.asOf = "";
    this.disclaimer = "";
    this.entities = loadEntitiesFile();
    this.ready = this.init();
  }

  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS pins (
        id TEXT PRIMARY KEY,
        colocator TEXT,
        lat DOUBLE PRECISION,
        lon DOUBLE PRECISION,
        street TEXT,
        city TEXT,
        state TEXT,
        zip TEXT,
        brand TEXT,
        systems TEXT[],
        n_addresses INTEGER,
        n_ein INTEGER,
        n_types INTEGER,
        tower BOOLEAN,
        notes TEXT,
        fun_url TEXT,
        source TEXT
      );
      CREATE TABLE IF NOT EXISTS flags (
        id TEXT PRIMARY KEY,
        pin_id TEXT REFERENCES pins(id),
        reason TEXT,
        note TEXT,
        created_at TIMESTAMPTZ
      );
      CREATE TABLE IF NOT EXISTS meta (
        k TEXT PRIMARY KEY,
        v TEXT
      );
      CREATE TABLE IF NOT EXISTS votes (
        id TEXT PRIMARY KEY,
        pin_id TEXT REFERENCES pins(id),
        kind TEXT DEFAULT 'sketchy',
        name TEXT DEFAULT 'Anonymous',
        created_at TIMESTAMPTZ
      );
    `);
    await this.pool.query(
      "ALTER TABLE votes ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'sketchy'"
    );
    await this.pool.query(
      "ALTER TABLE votes ADD COLUMN IF NOT EXISTS name TEXT DEFAULT 'Anonymous'"
    );
    const n = await this.pool.query("SELECT COUNT(*)::int AS c FROM pins");
    if (n.rows[0].c === 0) await this.loadSeed();
    else {
      const meta = await this.pool.query("SELECT k, v FROM meta");
      for (const row of meta.rows) {
        if (row.k === "as_of") this.asOf = row.v;
        if (row.k === "disclaimer") this.disclaimer = row.v;
      }
    }
  }

  async loadSeed() {
    const seed = loadSeedFile();
    this.asOf = seed.as_of;
    this.disclaimer = seed.disclaimer;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const p of seed.pins) {
        await client.query(
          `INSERT INTO pins
            (id, colocator, lat, lon, street, city, state, zip, brand, systems,
             n_addresses, n_ein, n_types, tower, notes, fun_url, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
           ON CONFLICT (id) DO UPDATE SET
             colocator=EXCLUDED.colocator, lat=EXCLUDED.lat, lon=EXCLUDED.lon,
             street=EXCLUDED.street, city=EXCLUDED.city, state=EXCLUDED.state,
             zip=EXCLUDED.zip, brand=EXCLUDED.brand, systems=EXCLUDED.systems,
             n_addresses=EXCLUDED.n_addresses, n_ein=EXCLUDED.n_ein,
             n_types=EXCLUDED.n_types, tower=EXCLUDED.tower, notes=EXCLUDED.notes,
             fun_url=EXCLUDED.fun_url, source=EXCLUDED.source`,
          [
            p.id,
            p.colocator,
            p.lat,
            p.lon,
            p.street,
            p.city,
            p.state,
            p.zip,
            p.brand,
            p.systems,
            p.n_addresses,
            p.n_ein,
            p.n_types,
            p.tower,
            p.notes || "",
            p.fun_url || "",
            p.source || "",
          ]
        );
      }
      await client.query(
        `INSERT INTO meta (k, v) VALUES ('as_of', $1), ('disclaimer', $2)
         ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`,
        [seed.as_of, seed.disclaimer]
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    return { pins: seed.pins.length, asOf: seed.as_of };
  }

  rowToPin(r) {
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
      systems: r.systems || [],
      n_addresses: r.n_addresses,
      n_ein: r.n_ein,
      n_types: r.n_types,
      tower: r.tower,
      notes: r.notes,
      fun_url: r.fun_url,
      source: r.source,
    };
  }

  async listPins() {
    await this.ready;
    const { rows } = await this.pool.query("SELECT * FROM pins");
    const votes = await this.pool.query(
      `SELECT pin_id,
              COUNT(*) FILTER (WHERE COALESCE(kind,'sketchy') = 'sketchy')::int AS sketchy,
              COUNT(*) FILTER (WHERE kind = 'ok')::int AS ok
       FROM votes GROUP BY pin_id`
    );
    const counts = new Map(
      votes.rows.map((r) => [r.pin_id, { sketchy: r.sketchy, ok: r.ok }])
    );
    return {
      asOf: this.asOf,
      disclaimer: this.disclaimer,
      pins: rows.map((r) => {
        const t = counts.get(r.id) || { sketchy: 0, ok: 0 };
        return {
          ...this.rowToPin(r),
          sketchy_count: t.sketchy,
          ok_count: t.ok,
          vote_count: t.sketchy,
          net: t.sketchy - t.ok,
        };
      }),
    };
  }

  async getPin(id) {
    await this.ready;
    const pin = await this.pool.query("SELECT * FROM pins WHERE id = $1", [id]);
    if (!pin.rows[0]) return null;
    const flags = await this.pool.query(
      "SELECT * FROM flags WHERE pin_id = $1 ORDER BY created_at DESC",
      [id]
    );
    const votes = await this.pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE COALESCE(kind,'sketchy') = 'sketchy')::int AS sketchy,
         COUNT(*) FILTER (WHERE kind = 'ok')::int AS ok
       FROM votes WHERE pin_id = $1`,
      [id]
    );
    const t = votes.rows[0] || { sketchy: 0, ok: 0 };
    const ballot = await this.pool.query(
      `SELECT kind, COALESCE(NULLIF(name, ''), 'Anonymous') AS name, created_at
       FROM votes WHERE pin_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [id]
    );
    return {
      pin: {
        ...this.rowToPin(pin.rows[0]),
        sketchy_count: t.sketchy,
        ok_count: t.ok,
        vote_count: t.sketchy,
        net: t.sketchy - t.ok,
      },
      flags: flags.rows,
      votes: ballot.rows.map(publicVote),
      entities: this.entities[id] || {},
    };
  }

  async addVote(id, kind = "sketchy", name) {
    await this.ready;
    const k = kind === "ok" ? "ok" : "sketchy";
    const exists = await this.pool.query("SELECT id FROM pins WHERE id = $1", [id]);
    if (!exists.rows[0]) return null;
    await this.pool.query(
      "INSERT INTO votes (id, pin_id, kind, name, created_at) VALUES ($1,$2,$3,$4,$5)",
      [
        `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        id,
        k,
        cleanVoterName(name),
        new Date().toISOString(),
      ]
    );
    const n = await this.pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE COALESCE(kind,'sketchy') = 'sketchy')::int AS sketchy,
         COUNT(*) FILTER (WHERE kind = 'ok')::int AS ok
       FROM votes WHERE pin_id = $1`,
      [id]
    );
    const t = n.rows[0];
    return { pin_id: id, ...t, vote_count: t.sketchy, net: t.sketchy - t.ok };
  }

  async topVoted(window = "all", limit = 10) {
    await this.ready;
    const since = windowStart(window);
    const params = [];
    let where = "";
    if (since) {
      params.push(since.toISOString());
      where = "WHERE created_at >= $1";
    }
    const votes = await this.pool.query(
      `SELECT pin_id,
              COUNT(*) FILTER (WHERE COALESCE(kind,'sketchy') = 'sketchy')::int AS sketchy,
              COUNT(*) FILTER (WHERE kind = 'ok')::int AS ok
       FROM votes ${where} GROUP BY pin_id`,
      params
    );
    const counts = {};
    const rows = [];
    for (const r of votes.rows) {
      counts[r.pin_id] = {
        sketchy: r.sketchy,
        ok: r.ok,
        net: r.sketchy - r.ok,
      };
    }
    if (votes.rows.length) {
      const ids = votes.rows.map((r) => r.pin_id);
      const pins = await this.pool.query("SELECT * FROM pins WHERE id = ANY($1)", [
        ids,
      ]);
      const byId = new Map(pins.rows.map((r) => [r.id, this.rowToPin(r)]));
      for (const r of votes.rows) {
        const pin = byId.get(r.pin_id);
        if (pin) rows.push(packVotedPin(pin, r));
      }
    }
    return { window, top: sortVoted(rows, limit), counts };
  }

  async boards(limit = 10) {
    const out = {};
    for (const w of VOTE_WINDOWS) {
      out[w.id] = await this.topVoted(w.id, limit);
    }
    return out;
  }

  async addFlag(id, reason, note) {
    await this.ready;
    if (!REASONS.includes(reason)) throw new Error("unknown reason");
    const exists = await this.pool.query("SELECT id FROM pins WHERE id = $1", [id]);
    if (!exists.rows[0]) return null;
    const row = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      pin_id: id,
      reason,
      note: String(note || "").slice(0, 500),
      created_at: new Date().toISOString(),
    };
    await this.pool.query(
      "INSERT INTO flags (id, pin_id, reason, note, created_at) VALUES ($1,$2,$3,$4,$5)",
      [row.id, row.pin_id, row.reason, row.note, row.created_at]
    );
    return row;
  }

  async top() {
    await this.ready;
    const pins = await this.pool.query("SELECT * FROM pins WHERE tower IS NOT TRUE");
    const flags = await this.pool.query(
      "SELECT pin_id, COUNT(*)::int AS c FROM flags GROUP BY pin_id"
    );
    const counts = new Map(flags.rows.map((r) => [r.pin_id, r.c]));
    return topTen(
      pins.rows.map((r) => this.rowToPin(r)),
      counts
    ).map((p) => ({ ...p, flag_count: counts.get(p.id) || 0 }));
  }

  async reload() {
    await this.ready;
    this.entities = loadEntitiesFile();
    return this.loadSeed();
  }
}

export const REASON_LABELS = {
  pmb: "PMB / mailbox box",
  mill: "Mill — many entities, thin footprint",
  virtual_office: "Virtual office",
  same_phone: "Same phone across entities",
  still_operating: "Still operating",
  i_was_there: "I was there",
};

export function openStore() {
  const url = process.env.DATABASE_URL;
  if (url && /^postgres(ql)?:\/\//i.test(url)) return new PostgresStore(url);
  return new MemoryStore();
}
