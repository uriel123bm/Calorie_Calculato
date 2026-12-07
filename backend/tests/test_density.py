"""Tests for density-aware volume conversions (כף/כפית/כוס/מ"ל/ליטר)."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.densities import density_for
from app.services.unit_converter import to_grams


client = TestClient(app)


def test_volume_units_default_to_water_density() -> None:
    """Without a known density, 1 כוס stays 240 g (legacy behaviour)."""
    assert to_grams(1, "כוס") == 240.0
    assert to_grams(15, "מ\"ל") == 15.0
    assert to_grams(2, "כף", None, None) == 30.0


def test_flour_cup_uses_density() -> None:
    """כוס קמח אחת ≈ 125 גרם, לא 240 גרם."""
    assert to_grams(1, "כוס", None, 0.52) == pytest.approx(124.8)


def test_tablespoon_of_honey_weighs_more_than_water() -> None:
    """דבש צפוף ממים: כף דבש ≈ 21 גרם."""
    assert to_grams(1, "כף", None, 1.42) == pytest.approx(21.3)


def test_density_ignored_for_mass_units_and_yechida() -> None:
    assert to_grams(100, "גרם", None, 0.52) == 100.0
    assert to_grams(1, "קילוגרם", None, 0.52) == 1000.0
    assert to_grams(2, "יחידה", 50.0, 0.52) == 100.0


def test_non_positive_density_falls_back_to_water() -> None:
    assert to_grams(1, "כוס", None, 0) == 240.0
    assert to_grams(1, "כוס", None, -1) == 240.0


def test_density_lookup_known_and_unknown_names() -> None:
    assert density_for("קמח") == pytest.approx(0.52)
    assert density_for("  קמח  ") == pytest.approx(0.52)
    assert density_for("מצרך לא מוכר בכלל") is None
    assert density_for("") is None


def test_analyze_route_applies_density_for_flour_cup() -> None:
    response = client.post(
        "/ingredients/analyze",
        json={"ingredient_name": "קמח", "quantity": 1, "unit": "כוס"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["density_g_per_ml"] == pytest.approx(0.52)
    assert body["quantity_in_grams"] == pytest.approx(124.8, abs=0.1)


def test_analyze_route_water_keeps_240g_per_cup() -> None:
    response = client.post(
        "/ingredients/analyze",
        json={"ingredient_name": "מים", "quantity": 1, "unit": "כוס"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["quantity_in_grams"] == pytest.approx(240.0, abs=0.1)


def test_recipe_calculate_uses_density_by_ingredient_name() -> None:
    response = client.post(
        "/recipe/calculate",
        json={
            "recipe_name": "בדיקה",
            "servings": 1,
            "ingredients": [
                {
                    "name": "קמח",
                    "quantity": 1,
                    "unit": "כוס",
                    "nutrition_per_100g": {
                        "calories": 364,
                        "protein": 10,
                        "carbohydrates": 76,
                        "sugar": 0,
                        "fat": 1,
                        "sodium": 2,
                    },
                }
            ],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["total_weight_g"] == pytest.approx(124.8, abs=0.1)
    assert body["total"]["calories"] == pytest.approx(364 * 1.248, abs=0.5)


def test_recipe_calculate_honours_client_supplied_density() -> None:
    """The frontend can echo the density it got from /ingredients/analyze."""
    response = client.post(
        "/recipe/calculate",
        json={
            "recipe_name": "בדיקה",
            "servings": 1,
            "ingredients": [
                {
                    "name": "מצרך לא מוכר בכלל",
                    "quantity": 100,
                    "unit": "מ\"ל",
                    "density_g_per_ml": 1.42,
                    "nutrition_per_100g": {
                        "calories": 300,
                        "protein": 0,
                        "carbohydrates": 80,
                        "sugar": 80,
                        "fat": 0,
                        "sodium": 0,
                    },
                }
            ],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["total_weight_g"] == pytest.approx(142.0, abs=0.1)
