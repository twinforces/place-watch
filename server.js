import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openStore, REASON_LABELS } from "./db.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;
const store = openStore();

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(ROOT, "public")));

app.get("/api/meta", (_req, res) => {
  res.json({
    reasons: REASON_LABELS,
    disclaimer:
      "Watch list of places that share a pin across public programs. Overlap is not a fraud determination.",
  });
});

app.get("/api/pins", async (_req, res) => {
  try {
    const data = await store.listPins();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

app.get("/api/top", async (_req, res) => {
  try {
    res.json({ top: await store.top() });
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

app.get("/api/pins/:id", async (req, res) => {
  try {
    const row = await store.getPin(req.params.id);
    if (!row) return res.status(404).json({ error: "not found" });
    res.json(row);
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

app.post("/api/pins/:id/flags", async (req, res) => {
  try {
    const flag = await store.addFlag(
      req.params.id,
      String(req.body?.reason || ""),
      req.body?.note
    );
    if (!flag) return res.status(404).json({ error: "not found" });
    res.status(201).json(flag);
  } catch (err) {
    res.status(400).json({ error: String(err.message || err) });
  }
});

app.post("/api/reload", async (req, res) => {
  const token = process.env.RELOAD_TOKEN;
  if (token && req.get("x-reload-token") !== token) {
    return res.status(401).json({ error: "unauthorized" });
  }
  try {
    res.json(await store.reload());
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(ROOT, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`place-watch on http://127.0.0.1:${PORT}`);
});
