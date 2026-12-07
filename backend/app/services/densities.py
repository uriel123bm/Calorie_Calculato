"""Per-ingredient densities (g/mL) for volume-based unit conversions.

A cup of flour is ~125 g, not ~240 g like water. When the user measures by
`כף` / `כפית` / `כוס` / `מ"ל` / `ליטר`, multiplying by the ingredient's
density keeps the calorie math honest for baking and cooking staples.

Data source: ``backend/app/data/ingredient_densities.json``, keyed by the
normalized local-dataset ingredient name. Unknown names return ``None`` and
the converter keeps the water assumption (~1 g/mL).
"""

from __future__ import annotations

import json
import re
import unicodedata
from functools import lru_cache
from typing import Optional

from app.core.config import settings


_PUNCT_RE = re.compile(r"[\s \-_\.,/\\!?\"'״׳`׃]+")


def _normalize(name: str) -> str:
    """Normalize a Hebrew/English ingredient name for matching.

    Mirrors ``nutrition_lookup._normalize`` so density keys line up with the
    local dataset names.
    """
    if not name:
        return ""
    decomposed = unicodedata.normalize("NFKC", name).lower().strip()
    decomposed = _PUNCT_RE.sub(" ", decomposed)
    decomposed = decomposed.replace("־", " ")
    return decomposed.strip()


@lru_cache(maxsize=1)
def _load_densities() -> dict[str, float]:
    path = settings.data_dir / "ingredient_densities.json"
    if not path.exists():
        return {}
    with path.open("r", encoding="utf-8") as f:
        payload = json.load(f)
    raw = payload.get("densities", {})
    return {
        _normalize(key): float(value)
        for key, value in raw.items()
        if isinstance(value, (int, float)) and value > 0
    }


def density_for(name: str) -> Optional[float]:
    """Return the known density (g/mL) for an ingredient name, or ``None``."""
    if not name:
        return None
    return _load_densities().get(_normalize(name))
