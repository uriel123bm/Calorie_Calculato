"""Integrity checks for the bundled Hebrew ingredient dataset."""

from __future__ import annotations

import json
import re
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "app" / "data" / "hebrew_ingredients.json"


def _items() -> list[dict]:
    return json.loads(DATA.read_text(encoding="utf-8"))["ingredients"]


def _norm(s: str) -> str:
    return re.sub(r"[\s\-_.,/!?\"'`]+", " ", s.lower()).strip()


def test_imported_names_do_not_collide_with_other_entries():
    items = _items()
    owners: dict[str, list[str]] = {}
    for item in items:
        for label in [item["name"], *item.get("aliases", [])]:
            owners.setdefault(_norm(label), []).append(item["name"])
    for item in items:
        if item.get("source") != "openfoodfacts":
            continue
        assert len(owners[_norm(item["name"])]) == 1, item["name"]


def test_every_entry_has_sane_nutrition():
    for item in _items():
        n = item["nutrition_per_100g"]
        assert all(n[k] >= 0 for k in n), item["name"]
        assert n["calories"] <= 900, item["name"]
        for k in ("protein", "carbohydrates", "fat"):
            assert n[k] <= 100, (item["name"], k)
        assert n["protein"] + n["carbohydrates"] + n["fat"] <= 105, item["name"]


def test_imported_entries_carry_openfoodfacts_provenance():
    imported = [i for i in _items() if i.get("source") == "openfoodfacts"]
    assert len(imported) > 100
    codes = [i["off_code"] for i in imported]
    assert all(re.fullmatch(r"\d{8,14}", c) for c in codes)
    assert len(codes) == len(set(codes))
