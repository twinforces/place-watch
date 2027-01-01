#!/usr/bin/env python3
"""Rebuild data/seed.json from the mailbox census cluster TSV.

  python3 scripts/export_seed.py \\
    --clusters /path/to/mailbox_ship_colocators_census/clusters.tsv
"""
from __future__ import annotations

import argparse
import csv
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SYS_ORDER = ("mailbox", "charity", "dot", "medicare", "ppp")
ENTITY_GROUPS = ("charity", "dot", "medicare", "ppp", "grant")
TYPE_TO_GROUP = {
    "charity": "charity",
    "bmf": "charity",
    "dot_carrier_phy": "dot",
    "dot_carrier_mail": "dot",
    "nppes_practice": "medicare",
    "nppes_mailing": "medicare",
    "ppp_borrower": "ppp",
    "grant": "grant",
}
ROLE_FROM_TYPE = {
    "nppes_mailing": "mailing",
    "dot_carrier_mail": "mailing",
    "sam_entity_mail": "mailing",
    "PAC_mailing": "mailing",
    "nppes_practice": "practice",
    "dot_carrier_phy": "physical",
    "sam_entity_phy": "physical",
    "PAC_business": "business",
    "PAC_contact": "contact",
    "PAC_custodian": "custodian",
    "officer": "officer",
    "contractor": "contractor",
}
PER_GROUP = 250
SEARCH_CARRIERS = "https://searchcarriers.com/company/"
NPI_VIEW = "https://npiregistry.cms.hhs.gov/provider-view/"


def slug(colocator: str) -> str | None:
    m = re.match(r"LL:(-?\d+\.\d+):(-?\d+\.\d+)$", colocator or "")
    if not m:
        return None
    lat, lon = m.group(1), m.group(2)

    def part(x: str) -> str:
        sign = "-" if float(x) < 0 else ""
        return sign + x.lstrip("-").replace(".", "-")

    return f"ll-{part(lat)}-{part(lon)}"


def parse_ll(colocator: str):
    m = re.match(r"LL:(-?\d+\.\d+):(-?\d+\.\d+)$", colocator or "")
    if not m:
        return None, None
    return float(m.group(1)), float(m.group(2))


def systems(types: str) -> list[str]:
    t = {x.strip() for x in (types or "").split("|") if x.strip()}
    out = ["mailbox"]
    if "charity" in t or "bmf" in t:
        out.append("charity")
    if "dot_carrier_phy" in t or "dot_carrier_mail" in t:
        out.append("dot")
    if "nppes_practice" in t or "nppes_mailing" in t:
        out.append("medicare")
    if "ppp_borrower" in t:
        out.append("ppp")
    return [s for s in SYS_ORDER if s in out]


def extras() -> list[dict]:
    extra_path = ROOT / "data" / "extras.json"
    if extra_path.exists():
        return json.loads(extra_path.read_text())
    return []


def ein_digits(raw: str) -> str:
    d = re.sub(r"\D", "", raw or "")
    return d if len(d) == 9 else ""


def pack_item(name: str, ein: str, line: str, group: str, extra: dict) -> dict:
    item = {"name": name, "ein": ein, "line": line}
    href = ""
    if group in ("charity", "grant") and ein:
        href = f"https://datarepublican.com/browse/?e={ein}"
    elif group == "dot":
        digits = re.sub(r"\D", "", extra.get("dot") or "")
        if digits:
            href = SEARCH_CARRIERS + digits
            item["dot"] = digits
    elif group == "medicare":
        npi = re.sub(r"\D", "", extra.get("npi") or "")
        if npi:
            href = NPI_VIEW + npi
            item["npi"] = npi
    elif group == "ppp":
        loan = (extra.get("loan") or "").strip()
        if loan:
            item["loan"] = loan
            href = (
                "https://projects.propublica.org/coronavirus/bailouts/search"
                f"?q={loan}&v=1"
            )
        amt = extra.get("amount")
        if amt not in (None, ""):
            item["amount"] = amt
        if extra.get("status"):
            item["status"] = extra["status"]
    if extra.get("role"):
        item["role"] = extra["role"]
    if extra.get("roles"):
        item["roles"] = extra["roles"]
    if href:
        item["href"] = href
    return item


def lookup_ids(db_path: Path, kind_ids: dict[str, set[str]]) -> dict[str, dict[str, dict]]:
    """kind -> owner_id -> extra fields."""
    out = {k: {} for k in kind_ids}
    if not db_path.is_file():
        return out
    import duckdb

    con = duckdb.connect(str(db_path), read_only=True)

    def chunk(seq, n=4000):
        seq = [x for x in seq if x]
        for i in range(0, len(seq), n):
            yield seq[i : i + n]

    for part in chunk(kind_ids.get("dot") or []):
        for oid, num in con.execute(
            "SELECT CAST(id AS VARCHAR), dot_number FROM dot_carriers WHERE CAST(id AS VARCHAR) IN (SELECT UNNEST(?))",
            [part],
        ).fetchall():
            out["dot"][oid] = {"dot": num}
    for part in chunk(kind_ids.get("medicare") or []):
        for oid, npi in con.execute(
            "SELECT CAST(id AS VARCHAR), npi FROM medicare_providers WHERE CAST(id AS VARCHAR) IN (SELECT UNNEST(?))",
            [part],
        ).fetchall():
            out["medicare"][oid] = {"npi": npi}
    for part in chunk(kind_ids.get("ppp") or []):
        for oid, loan, amt, status in con.execute(
            """
            SELECT CAST(id AS VARCHAR), loan_number, current_approval_amount, loan_status
            FROM ppp_loans WHERE CAST(id AS VARCHAR) IN (SELECT UNNEST(?))
            """,
            [part],
        ).fetchall():
            out["ppp"][oid] = {"loan": loan, "amount": amt, "status": status}
    for part in chunk(kind_ids.get("grant") or []):
        for oid, rec, back in con.execute(
            """
            SELECT CAST(grant_id AS VARCHAR), recipient_ein, recipient_ein_backfilled
            FROM Grants WHERE CAST(grant_id AS VARCHAR) IN (SELECT UNNEST(?))
            """,
            [part],
        ).fetchall():
            out["grant"][oid] = {
                "recipient_ein": rec,
                "recipient_ein_backfilled": back,
            }
    con.close()
    return out


def write_entities(hits_path: Path, dest: Path, db_path: Path | None = None) -> int:
    buckets: dict[str, dict[str, dict[str, dict]]] = {}
    if not hits_path.is_file():
        dest.write_text("{}")
        return 0
    rows = []
    kind_ids = {"dot": set(), "medicare": set(), "ppp": set(), "grant": set()}
    with hits_path.open(newline="") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            group = TYPE_TO_GROUP.get((row.get("address_type") or "").strip())
            if not group:
                continue
            oid = (row.get("owner_id") or "").strip()
            if oid and group in kind_ids:
                kind_ids[group].add(oid)
            rows.append(row)
    extras = lookup_ids(db_path, kind_ids) if db_path else {k: {} for k in kind_ids}

    for row in rows:
        group = TYPE_TO_GROUP.get((row.get("address_type") or "").strip())
        sid = slug(row.get("colocator") or "")
        name = (row.get("name") or "").strip()
        if not group or not sid or not name:
            continue
        oid = (row.get("owner_id") or "").strip()
        found = (extras.get(group) or {}).get(oid) or {}
        ein = ein_digits(row.get("ein") or "")
        if group == "grant":
            ein = (
                ein_digits(found.get("recipient_ein_backfilled") or "")
                or ein_digits(found.get("recipient_ein") or "")
                or ein
            )
        extra = {
            "dot": str(found.get("dot") or ""),
            "npi": str(found.get("npi") or ""),
            "loan": str(found.get("loan") or ""),
            "amount": found.get("amount"),
            "status": found.get("status") or "",
            "role": ROLE_FROM_TYPE.get((row.get("address_type") or "").strip(), ""),
        }
        key = f"{name.upper()}\t{ein}\t{extra['dot']}\t{extra['npi']}\t{extra['loan']}"
        pin = buckets.setdefault(sid, {})
        grp = pin.setdefault(group, {})
        role = extra["role"]
        if key in grp:
            if role:
                item = grp[key]
                roles = set(item.get("roles") or [])
                if item.get("role"):
                    roles.add(item["role"])
                roles.add(role)
                item["roles"] = sorted(roles)
                item["role"] = "both" if roles >= {"mailing", "practice"} and len(roles) == 2 else (
                    next(iter(roles)) if len(roles) == 1 else item.get("role")
                )
            continue
        item = pack_item(name, ein, (row.get("address_line1") or "").strip(), group, extra)
        if role:
            item["roles"] = [role]
        grp[key] = item

    out: dict[str, dict] = {}
    for sid, groups in buckets.items():
        packed = {}
        for g in ENTITY_GROUPS:
            items = sorted((groups.get(g) or {}).values(), key=lambda x: x["name"].lower())
            packed[g] = {"total": len(items), "items": items[:PER_GROUP]}
        out[sid] = packed
    dest.write_text(json.dumps(out, separators=(",", ":")))
    return len(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--clusters",
        default=str(
            Path.home()
            / "Development/datarepublican/990tools/dot_reporting/reports/"
            "mailbox_ship_colocators_census/clusters.tsv"
        ),
    )
    ap.add_argument(
        "--ghosts",
        default=str(Path.home() / "Development/grumpytechbro.com/fun/mailbox_ghosts"),
    )
    ap.add_argument("--as-of", default="2026-12-22")
    ap.add_argument(
        "--hits",
        default="",
        help="hits.tsv next to clusters by default",
    )
    ap.add_argument(
        "--db",
        default="/Volumes/Data/final/irs990.duckdb",
        help="DuckDB warehouse for USDOT, NPI, PPP loan, grant EIN",
    )
    args = ap.parse_args()

    clusters = Path(args.clusters)
    ghost_dir = Path(args.ghosts)
    ghosts = {p.name for p in ghost_dir.glob("ghost-ll-*.html")} if ghost_dir.is_dir() else set()

    pins = []
    with clusters.open() as f:
        for row in csv.DictReader(f, delimiter="\t"):
            colocator = row["colocator"]
            lat, lon = parse_ll(colocator)
            sid = slug(colocator)
            if lat is None or not sid:
                continue
            n_addr = int(row["n_addresses"] or 0)
            ghost = f"ghost-{sid}.html"
            fun = (
                f"https://www.grumpytechbro.com/fun/mailbox_ghosts/{ghost}"
                if ghost in ghosts
                else ""
            )
            pins.append(
                {
                    "id": sid,
                    "colocator": colocator,
                    "lat": lat,
                    "lon": lon,
                    "street": row.get("poi_line1") or "",
                    "city": row.get("poi_city") or "",
                    "state": (row.get("poi_state") or "").upper(),
                    "zip": row.get("poi_zip") or "",
                    "brand": row.get("poi_brands") or "",
                    "systems": systems(row.get("address_types") or ""),
                    "n_addresses": n_addr,
                    "n_ein": int(row["n_ein"] or 0),
                    "n_types": int(row["n_types"] or 0),
                    "tower": n_addr >= 500,
                    "notes": "",
                    "fun_url": fun,
                    "source": "mailbox_clusters",
                }
            )

    have = {p["id"] for p in pins}
    for e in extras():
        if e.get("id") and e["id"] not in have:
            pins.append(e)
            have.add(e["id"])

    out = ROOT / "data" / "seed.json"
    out.write_text(
        json.dumps(
            {
                "as_of": args.as_of,
                "watch_list": True,
                "disclaimer": (
                    "Watch list of places that share a pin across public programs. "
                    "Overlap is not a fraud determination."
                ),
                "pins": pins,
            },
            separators=(",", ":"),
        )
    )
    print(f"wrote {out} pins={len(pins)}")

    hits = Path(args.hits) if args.hits else clusters.with_name("hits.tsv")
    ent = ROOT / "data" / "entities.json"
    db = Path(args.db) if args.db else None
    n = write_entities(hits, ent, db if db and db.is_file() else None)
    print(f"wrote {ent} pins_with_entities={n} bytes={ent.stat().st_size}")


if __name__ == "__main__":
    main()
