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


if __name__ == "__main__":
    main()
