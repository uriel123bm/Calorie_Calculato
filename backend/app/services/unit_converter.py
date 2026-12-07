"""Convert user-supplied quantities (in Hebrew units) to grams.

Volume-based units (`מ"ל`, `ליטר`, `כף`, `כפית`, `כוס`) are converted through
their millilitre-equivalent and multiplied by the ingredient's density (g/mL)
when one is known (see ``app/services/densities.py``). Without a known density
they keep the legacy water-like assumption of ~1 g/mL, so behaviour for
unmapped ingredients is unchanged.

For ``יחידה`` the gram weight comes from ``unit_weight_g`` in the **local**
ingredient dataset. **Keep it aligned with how users measure the same portion in
millilitres** — e.g. if one retail bottle is 330 mL, set ``unit_weight_g`` to
``330`` so that "1 יחידה" and "330 מ\"ל" yield the same total calories.
"""

from __future__ import annotations

from typing import Optional


# Conversion table: 1 <unit> = X grams.
# Volume-based units assume water density (1 g / mL) unless a per-ingredient
# density is supplied via ``density_g_per_ml``.
_UNIT_TO_GRAMS: dict[str, float] = {
    "גרם": 1.0,
    "קילוגרם": 1000.0,
    "מ\"ל": 1.0,
    "ליטר": 1000.0,
    "כף": 15.0,
    "כפית": 5.0,
    "כוס": 240.0,
}

# Units whose gram conversion is volume-based and therefore density-aware.
_VOLUME_UNITS: frozenset = frozenset({"מ\"ל", "ליטר", "כף", "כפית", "כוס"})


DEFAULT_UNIT_WEIGHT_G = 100.0


def to_grams(
    quantity: float,
    unit: str,
    unit_weight_g: Optional[float] = None,
    density_g_per_ml: Optional[float] = None,
) -> float:
    """Convert ``quantity`` of ``unit`` to grams.

    Args:
        quantity: Amount supplied by the user (must be > 0).
        unit: One of the supported Hebrew unit strings.
        unit_weight_g: Required when ``unit == "יחידה"`` to express the gram
            weight of a single piece of the ingredient. If not provided, falls
            back to ``DEFAULT_UNIT_WEIGHT_G``.
        density_g_per_ml: Optional ingredient density in g/mL. Applied only to
            volume-based units (`מ"ל`, `ליטר`, `כף`, `כפית`, `כוס`); mass units
            and ``יחידה`` ignore it. Missing or non-positive values keep the
            water assumption (~1 g/mL).

    Raises:
        ValueError: If ``quantity`` is not positive or ``unit`` is unknown.
    """

    if quantity <= 0:
        raise ValueError("quantity must be positive")

    normalized = unit.strip()

    if normalized == "יחידה":
        weight = unit_weight_g if unit_weight_g and unit_weight_g > 0 else DEFAULT_UNIT_WEIGHT_G
        return quantity * weight

    factor = _UNIT_TO_GRAMS.get(normalized)
    if factor is None:
        raise ValueError(f"Unsupported unit: {unit!r}")

    grams = quantity * factor
    if normalized in _VOLUME_UNITS and density_g_per_ml and density_g_per_ml > 0:
        grams = grams * density_g_per_ml
    return grams


SUPPORTED_UNITS: tuple[str, ...] = (
    "גרם",
    "קילוגרם",
    "מ\"ל",
    "ליטר",
    "כף",
    "כפית",
    "כוס",
    "יחידה",
)
