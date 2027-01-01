# Place Watch

Watch list of places that share a pin across mailbox stores, 990/charity, DOT/FMCSA, Medicare/NPPES, and PPP. Ranking is system overlap, one pin per metro. Flags are closed reason tags. Overlap is not a fraud determination.

## Run locally

```bash
npm install
npm start   # http://127.0.0.1:8787
```

Uses in-memory pins from `data/seed.json` and writes flags to `data/flags.json` unless `DATABASE_URL` is a Postgres URL (Grok Build Apps provisions that).

## Refresh the seed from 990tools

```bash
python3 scripts/export_seed.py \
  --clusters ~/Development/datarepublican/990tools/dot_reporting/reports/mailbox_ship_colocators_census/clusters.tsv
```

That also writes `data/entities.json` from `hits.tsv` (names at each pin, capped at 80 per Charity / DOT / Medicare / PPP / Grants). Then `POST /api/reload`.

Then `POST /api/reload` (send `x-reload-token` if `RELOAD_TOKEN` is set).

Hand pins (Champion, Lee/Tran suite) live in `data/extras.json`.
