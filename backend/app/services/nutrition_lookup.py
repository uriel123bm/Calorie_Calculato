"""Multi-tier nutrition lookup.

Resolution order:
    1. Local hand-curated Hebrew JSON dataset (high confidence).
    2. Open Food Facts public search API (medium confidence).
    3. Returns ``None`` so the caller can invoke the AI fallback.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from typing import Optional

import httpx

from app.core.config import settings
from app.models.ingredient import NutritionPer100g, NutritionSource
from app.services.nutrition_sanity import macros_implausible


# ---------------------------------------------------------------------------
# Result type
# ---------------------------------------------------------------------------


@dataclass
class LookupResult:
    nutrition: NutritionPer100g
    confidence: float
    source: NutritionSource
    matched_name: str
    unit_weight_g: Optional[float] = None
    needs_confirmation: bool = False
    # True only for an exact hit on a catalog name or alias: the one case where
    # the bot may record without asking.
    exact: bool = False


# ---------------------------------------------------------------------------
# Normalization helpers
# ---------------------------------------------------------------------------


_PUNCT_RE = re.compile(r"[\s\u00A0\-_\.,/\\!?\"'״׳`׃]+")

# "5 אחוז" is how people write "5%"; the catalog uses the sign.
_PERCENT_WORDS = {"אחוז": "%", "אחוזים": "%", "percent": "%"}
# Packaging words carry no nutrition: "קופסת קוטג' 5 אחוז" is "קוטג' 5%".
_CONTAINER_WORDS = frozenset(
    {
        "קופסת", "קופסה", "קופסא", "גביע", "גביעים", "יחידה", "יחידות", "מנה", "מנות",
        "חבילה", "חבילת", "פרוסה", "פרוסות", "בקבוק", "בקבוקון", "כוס", "כוסות",
        "כף", "כפית", "צלחת", "אריזה", "אריזת", "שקית", "פחית", "קרטון", "מארז",
        "pack", "packet", "cup", "slice", "can", "bottle", "box",
    }
)


def _normalize(name: str) -> str:
    """Normalize a Hebrew/English ingredient name for matching."""
    if not name:
        return ""
    decomposed = unicodedata.normalize("NFKC", name).lower().strip()
    decomposed = _PUNCT_RE.sub(" ", decomposed)
    decomposed = decomposed.replace("\u05BE", " ")
    tokens = [_PERCENT_WORDS.get(token, token) for token in decomposed.split()]
    collapsed = re.sub(r"\s*%\s*", "%", " ".join(tokens))
    return collapsed.strip()


def _strip_containers(normalized: str) -> str:
    """Drop packaging words, keeping the food itself ('קופסת קוטג 5%' -> 'קוטג 5%')."""
    tokens = [token for token in normalized.split() if token not in _CONTAINER_WORDS]
    core = " ".join(tokens).strip()
    return core or normalized


# ---------------------------------------------------------------------------
# Local dataset
# ---------------------------------------------------------------------------


@lru_cache(maxsize=1)
def _load_local_dataset() -> list[dict]:
    path = settings.data_dir / "hebrew_ingredients.json"
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8") as f:
        payload = json.load(f)
    return payload.get("ingredients", [])


_COOKED_WORDS = frozenset(
    {"מבושל", "מבושלת", "מבושלים", "מבושלות", "מוכן", "מוכנה", "בישול", "cooked", "boiled"}
)


def _is_cooked(phrase: str) -> bool:
    return any(word in _COOKED_WORDS for word in phrase.split())


def _words_contained(nc: str, needle: str) -> bool:
    """All catalog words appear in the user's phrase, in any order ('אורז לבן מבושל' ⊇ 'אורז מבושל')."""
    words = nc.split()
    return len(words) > 1 and set(words) <= set(needle.split())


def _phrase_as_whole_words(haystack: str, phrase: str) -> bool:
    """True if ``phrase`` appears in ``haystack`` as whole token(s), not mid-token.

    Prevents 'cola'→'chocolat' and 'חלב'→'חלבון' false positives from raw
    substring containment.
    """
    if not phrase or not haystack:
        return False
    if phrase == haystack:
        return True
    return re.search(rf"(?<!\S){re.escape(phrase)}(?!\S)", haystack) is not None


def _substring_rank_key(
    needle: str, nc: str, dataset_index: int
) -> Optional[tuple[int, int, int, int | float, int]]:
    """Ranking key for non-exact containment (higher tuple compares greater).

    Cooked and raw values differ ~3x for grains/pasta, so a candidate whose
    cooked/raw state matches the user's phrase always outranks one that doesn't.
    """
    if not nc or nc == needle:
        return None
    same_state = int(_is_cooked(nc) == _is_cooked(needle))
    # User typed a longer phrase that contains this catalog phrase — prefer longest match.
    if _phrase_as_whole_words(needle, nc):
        return (3, same_state, 1, len(nc), -dataset_index)
    if _words_contained(nc, needle):
        return (3, same_state, 0, len(nc), -dataset_index)
    # User typed shorthand contained in catalog name — prefer shorter ingredient name (dry vs cooked rows).
    if _phrase_as_whole_words(nc, needle):
        return (2, same_state, 0, -len(nc), -dataset_index)
    return None


def _local_candidates(name: str, limit: int = 3) -> list[LookupResult]:
    """Every plausible local match, best first.

    An exact hit on a catalog name or alias (after dropping packaging words and
    normalising "%") is the only confident answer; anything else is a guess the
    bot must show before it records.
    """
    needle = _normalize(name)
    if not needle:
        return []
    core = _strip_containers(needle)

    dataset = _load_local_dataset()
    scored: dict[int, tuple[tuple[int, int, int, int], dict, str, bool]] = {}

    for i, entry in enumerate(dataset):
        for cand in [entry["name"], *entry.get("aliases", [])]:
            nc = _normalize(str(cand) if cand else "")
            if not nc:
                continue
            label = str(cand).strip() or entry["name"]
            if nc == needle or nc == core:
                key, exact = (5, 0, len(nc), -i), True
            else:
                rk = _substring_rank_key(core, nc, i)
                if rk is None:
                    continue
                key, exact = (int(rk[0]), int(rk[1]), int(rk[2]), int(rk[3])), False
            previous = scored.get(i)
            if previous is None or key > previous[0]:
                scored[i] = (key, entry, label, exact)

    ordered = sorted(scored.values(), key=lambda item: item[0], reverse=True)[:limit]
    results: list[LookupResult] = []
    for key, entry, label, exact in ordered:
        tier = key[0]
        confidence = 0.95 if exact else (0.85 if tier >= 3 else 0.8)
        results.append(
            LookupResult(
                nutrition=NutritionPer100g(**entry["nutrition_per_100g"]),
                confidence=confidence,
                source="local",
                matched_name=label,
                unit_weight_g=entry.get("unit_weight_g"),
                needs_confirmation=not exact,
                exact=exact,
            )
        )
    return results


def _local_lookup(name: str) -> Optional[LookupResult]:
    candidates = _local_candidates(name, limit=1)
    return candidates[0] if candidates else None


# ---------------------------------------------------------------------------
# Open Food Facts
# ---------------------------------------------------------------------------


_OFF_SEARCH_URL = "https://world.openfoodfacts.org/cgi/search.pl"
_HAS_HEBREW = re.compile(r"[\u0590-\u05FF]")


def _off_match_score(user_query: str, product: dict) -> float:
    """Heuristic 0..1: how well the product titles match the user's search terms."""
    nq = _normalize(user_query)
    if not nq:
        return 0.0
    best = 0.0
    he = (product.get("product_name_he") or "").strip()
    en = (product.get("product_name") or "").strip()
    # Prefer Hebrew display name when present and actually Hebrew.
    weighted: list[tuple[str, float]] = []
    if he and _HAS_HEBREW.search(he):
        weighted.append((he, 1.1))
    elif he:
        weighted.append((he, 1.02))
    if en:
        weighted.append((en, 1.0))
    for title, w in weighted:
        nt = _normalize(title)
        if not nt:
            continue
        s: float
        if nq == nt:
            s = 1.0
        elif _phrase_as_whole_words(nt, nq) or _phrase_as_whole_words(nq, nt):
            s = 0.82 + 0.08 * min(len(nq), len(nt)) / max(len(nq), len(nt), 1)
        else:
            tq, tt = set(nq.split()), set(nt.split())
            inter = len(tq & tt)
            s = 0.42 * (inter / max(len(tq), 1)) if inter else 0.0
        best = max(best, min(1.0, s * w))
    return min(1.0, best)


# Whole-word title hits land near 0.82. Below this, the title only shares some tokens.
OFF_STRONG_SCORE = 0.75
# A single shared token on a long query is ~0.2 and is not a suggestion.
OFF_MIN_SCORE = 0.40


def _confidence_from_off_score(score: float) -> float:
    """Map heuristic match strength to numeric confidence (~0.55 weak .. ~0.72 strong)."""
    return round(min(0.72, max(0.55, 0.55 + score * 0.17)), 3)


def off_suggestion(score: float) -> Optional[tuple[bool, float]]:
    """``None`` when the OFF title is too weak to show.

    Otherwise ``(needs_confirmation, confidence)``.
    """
    if score < OFF_MIN_SCORE:
        return None
    return (score < OFF_STRONG_SCORE, _confidence_from_off_score(score))


def _safe_float(value: object) -> float:
    try:
        if value is None or value == "":
            return 0.0
        return max(float(value), 0.0)
    except (TypeError, ValueError):
        return 0.0


def _map_off_product(product: dict) -> Optional[NutritionPer100g]:
    nutriments = product.get("nutriments") or {}

    calories = nutriments.get("energy-kcal_100g")
    if calories in (None, "", 0):
        kj = nutriments.get("energy_100g") or nutriments.get("energy-kj_100g")
        calories = (_safe_float(kj) / 4.184) if kj else 0

    if not (calories or nutriments.get("proteins_100g") or nutriments.get("carbohydrates_100g")
            or nutriments.get("fat_100g")):
        return None

    sodium_g = nutriments.get("sodium_100g")
    if sodium_g in (None, ""):
        salt_g = _safe_float(nutriments.get("salt_100g"))
        sodium_g = salt_g / 2.5 if salt_g else 0

    return NutritionPer100g(
        calories=_safe_float(calories),
        protein=_safe_float(nutriments.get("proteins_100g")),
        carbohydrates=_safe_float(nutriments.get("carbohydrates_100g")),
        sugar=_safe_float(nutriments.get("sugars_100g")),
        fat=_safe_float(nutriments.get("fat_100g")),
        sodium=_safe_float(sodium_g) * 1000,
    )


async def _openfoodfacts_candidates(name: str, limit: int = 2) -> list[LookupResult]:
    params = {
        "search_terms": name,
        "search_simple": 1,
        "action": "process",
        "json": 1,
        "page_size": 24,
        "fields": "product_name,product_name_he,brands,nutriments",
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                _OFF_SEARCH_URL,
                params=params,
                headers={"User-Agent": "RecipeCalorieCalculator/0.1 (educational)"},
            )
        if resp.status_code != 200:
            return None
        data = resp.json()
    except (httpx.HTTPError, ValueError):
        return None

    ranked: list[tuple[float, NutritionPer100g, str]] = []
    for product in data.get("products", []):
        nutrition = _map_off_product(product)
        if nutrition is None or macros_implausible(nutrition):
            continue
        sc = _off_match_score(name, product)
        if off_suggestion(sc) is None:
            continue
        matched = (
            product.get("product_name_he")
            or product.get("product_name")
            or name
        )
        ranked.append((sc, nutrition, str(matched)))

    if not ranked:
        return []

    ranked.sort(key=lambda t: t[0], reverse=True)
    results: list[LookupResult] = []
    for score, nutrition, matched in ranked[:limit]:
        decision = off_suggestion(score)
        if decision is None:
            continue
        _, confidence = decision
        # Open Food Facts titles are crowd-sourced and its Hebrew search is
        # loose: a hit is a suggestion to confirm, never a confirmed match.
        results.append(
            LookupResult(
                nutrition=nutrition,
                confidence=confidence,
                source="openfoodfacts",
                matched_name=matched,
                needs_confirmation=True,
                exact=False,
            )
        )
    return results


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


async def lookup_candidates(name: str, limit: int = 3) -> list[LookupResult]:
    """Every plausible match for ``name``, best first — what the bot shows the user.

    The local catalog answers first. Open Food Facts is consulted when the local
    catalog has no exact hit, and its results are always marked as needing
    confirmation: its Hebrew titles are crowd-sourced and its search is loose, so
    a plausible-but-wrong product is exactly the failure this guards against.
    """
    local = _local_candidates(name, limit=limit)
    if local and local[0].exact:
        # One confident answer needs no menu: the exact product is the answer.
        return local[:1]

    remaining = max(1, limit - len(local))
    off = await _openfoodfacts_candidates(name, limit=remaining)
    merged = list(local)
    seen = {_normalize(item.matched_name) for item in merged}
    for candidate in off:
        key = _normalize(candidate.matched_name)
        if key in seen:
            continue
        seen.add(key)
        merged.append(candidate)
    return merged[:limit]


async def lookup(name: str) -> Optional[LookupResult]:
    """Resolve nutrition for ``name`` using the local then OFF tiers.

    Returns ``None`` if neither tier produced a hit; callers should then fall
    back to the AI estimator.
    """
    local = _local_lookup(name)
    if local is not None:
        return local
    off = await _openfoodfacts_candidates(name, limit=1)
    return off[0] if off else None
