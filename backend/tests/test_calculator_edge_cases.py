"""Edge-case tests for the pure calculation engine (app/services/calculator.py)."""

import pytest

from app.models.ingredient import NutritionPer100g
from app.services.calculator import (
    for_quantity,
    per_100g,
    per_serving,
    round_nutrition,
    sum_nutrition,
)


def _sample() -> NutritionPer100g:
    return NutritionPer100g(
        calories=250.0,
        protein=10.0,
        carbohydrates=30.0,
        sugar=12.0,
        fat=8.0,
        sodium=400.0,
    )


class TestForQuantity:
    def test_zero_grams_returns_zeros(self) -> None:
        result = for_quantity(_sample(), 0)
        assert result.calories == 0
        assert result.protein == 0
        assert result.sodium == 0

    def test_negative_grams_returns_zeros(self) -> None:
        result = for_quantity(_sample(), -50)
        assert result == NutritionPer100g()

    def test_100g_is_identity(self) -> None:
        sample = _sample()
        result = for_quantity(sample, 100)
        assert result.calories == sample.calories
        assert result.protein == sample.protein
        assert result.carbohydrates == sample.carbohydrates
        assert result.sugar == sample.sugar
        assert result.fat == sample.fat
        assert result.sodium == sample.sodium

    def test_fractional_grams_scale_linearly(self) -> None:
        result = for_quantity(_sample(), 37.5)
        assert result.calories == pytest.approx(93.75)
        assert result.protein == pytest.approx(3.75)
        assert result.sodium == pytest.approx(150.0)

    def test_zero_input_stays_zero(self) -> None:
        result = for_quantity(NutritionPer100g(), 250)
        assert result == NutritionPer100g()

    def test_large_quantity(self) -> None:
        result = for_quantity(_sample(), 10_000)
        assert result.calories == pytest.approx(25_000.0)


class TestSumNutrition:
    def test_empty_iterable_returns_zeros(self) -> None:
        assert sum_nutrition([]) == NutritionPer100g()

    def test_single_item_is_identity(self) -> None:
        sample = _sample()
        result = sum_nutrition([sample])
        assert result.calories == sample.calories
        assert result.sodium == sample.sodium

    def test_multiple_items_sum_field_by_field(self) -> None:
        a = NutritionPer100g(calories=100, protein=5, sodium=100)
        b = NutritionPer100g(calories=50, protein=2.5, fat=1, sodium=50)
        result = sum_nutrition([a, b])
        assert result.calories == pytest.approx(150)
        assert result.protein == pytest.approx(7.5)
        assert result.fat == pytest.approx(1)
        assert result.sodium == pytest.approx(150)
        assert result.carbohydrates == 0
        assert result.sugar == 0

    def test_accepts_generator(self) -> None:
        items = (NutritionPer100g(calories=10) for _ in range(3))
        assert sum_nutrition(items).calories == pytest.approx(30)


class TestPer100g:
    def test_zero_total_grams_returns_zeros(self) -> None:
        assert per_100g(_sample(), 0) == NutritionPer100g()

    def test_negative_total_grams_returns_zeros(self) -> None:
        assert per_100g(_sample(), -200) == NutritionPer100g()

    def test_normalizes_to_100g(self) -> None:
        total = NutritionPer100g(calories=500, protein=20, sodium=800)
        result = per_100g(total, 250)
        assert result.calories == pytest.approx(200)
        assert result.protein == pytest.approx(8)
        assert result.sodium == pytest.approx(320)

    def test_round_trip_with_for_quantity(self) -> None:
        sample = _sample()
        total = for_quantity(sample, 350)
        assert per_100g(total, 350).calories == pytest.approx(sample.calories)


class TestPerServing:
    def test_zero_servings_returns_zeros(self) -> None:
        assert per_serving(_sample(), 0) == NutritionPer100g()

    def test_negative_servings_returns_zeros(self) -> None:
        assert per_serving(_sample(), -2) == NutritionPer100g()

    def test_divides_all_fields(self) -> None:
        total = NutritionPer100g(calories=600, protein=24, sugar=18, sodium=900)
        result = per_serving(total, 4)
        assert result.calories == pytest.approx(150)
        assert result.protein == pytest.approx(6)
        assert result.sugar == pytest.approx(4.5)
        assert result.sodium == pytest.approx(225)

    def test_single_serving_is_identity(self) -> None:
        sample = _sample()
        assert per_serving(sample, 1).calories == sample.calories


class TestRoundNutrition:
    def test_default_two_digits(self) -> None:
        value = NutritionPer100g(calories=93.757, protein=3.7521)
        result = round_nutrition(value)
        assert result.calories == 93.76
        assert result.protein == 3.75

    def test_custom_ndigits(self) -> None:
        value = NutritionPer100g(calories=93.757, sodium=123.456)
        result = round_nutrition(value, 0)
        assert result.calories == 94
        assert result.sodium == 123

    def test_zeros_stay_zero(self) -> None:
        assert round_nutrition(NutritionPer100g()) == NutritionPer100g()
