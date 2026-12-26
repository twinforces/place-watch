import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.join(ROOT, "data", "seed.json");
const FLAGS_PATH = path.join(ROOT, "data", "flags.json");

const REASONS = [
  "pmb",
  "mill",
  "virtual_office",
  "same_phone",
  "still_operating",
  "i_was_there",
];

function loadSeedFile() {
  return JSON.parse(fs.readFileSync(SEED_PATH, "utf8"));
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
    this.flags = fs.existsSync(FLAGS_PATH)
      ? JSON.parse(fs.readFileSync(FLAGS_PATH, "utf8"))
      : [];
  }

  persistFlags() {
    fs.mkdirSync(path.dirname(FLAGS_PATH), { recursive: true });
    fs.writeFileSync(FLAGS_PATH, JSON.stringify(this.flags, null, 2));
  }

  flagCounts() {
    const m = new Map();
    for (const f of this.flags) m.set(f.pin_id, (m.get(f.pin_id) || 0) + 1);
    return m;
  }

  async listPins() {
    return { asOf: this.asOf, disclaimer: this.disclaimer, pins: this.pins };
  }

  async getPin(id) {
    const pin = this.byId.get(id);
    if (!pin) return null;
    const flags = this.flags.filter((f) => f.pin_id === id);
    return { pin, flags };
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
    return { pins: this.pins.length, asOf: this.asOf };
  }
}

class PostgresStore {
  constructor(url) {
    this.pool = new pg.Pool({ connectionString: url, max: 4 });
    this.asOf = "";
    this.disclaimer = "";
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
    `);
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
    return {
      asOf: this.asOf,
      disclaimer: this.disclaimer,
      pins: rows.map((r) => this.rowToPin(r)),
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
    return { pin: this.rowToPin(pin.rows[0]), flags: flags.rows };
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
