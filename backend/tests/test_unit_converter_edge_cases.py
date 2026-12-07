"""Edge-case tests for Hebrew unit conversion (app/services/unit_converter.py)."""

import pytest

from app.services.unit_converter import (
    DEFAULT_UNIT_WEIGHT_G,
    SUPPORTED_UNITS,
    to_grams,
)


class TestQuantityValidation:
    def test_zero_quantity_raises(self) -> None:
        with pytest.raises(ValueError, match="positive"):
            to_grams(0, "גרם")

    def test_negative_quantity_raises(self) -> None:
        with pytest.raises(ValueError, match="positive"):
            to_grams(-5, "כוס")

    def test_unknown_unit_raises(self) -> None:
        with pytest.raises(ValueError, match="Unsupported unit"):
            to_grams(1, "מגה-גרם")

    def test_empty_unit_raises(self) -> None:
        with pytest.raises(ValueError, match="Unsupported unit"):
            to_grams(1, "")


class TestMassUnits:
    def test_grams_are_identity(self) -> None:
        assert to_grams(42, "גרם") == 42.0

    def test_kilograms(self) -> None:
        assert to_grams(1.5, "קילוגרם") == 1500.0

    def test_mass_units_ignore_density(self) -> None:
        """Density applies only to volume units; grams must never change."""
        assert to_grams(100, "גרם", None, 2.0) == 100.0
        assert to_grams(1, "קילוגרם", None, 0.5) == 1000.0


class TestUnitNormalization:
    def test_surrounding_whitespace_is_stripped(self) -> None:
        assert to_grams(10, "  גרם  ") == 10.0

    def test_fractional_quantity(self) -> None:
        assert to_grams(0.5, "כוס") == pytest.approx(120.0)


class TestYechida:
    def test_default_weight_when_missing(self) -> None:
        assert to_grams(1, "יחידה") == DEFAULT_UNIT_WEIGHT_G

    def test_default_weight_when_zero(self) -> None:
        assert to_grams(2, "יחידה", 0) == 2 * DEFAULT_UNIT_WEIGHT_G

    def test_default_weight_when_negative(self) -> None:
        assert to_grams(1, "יחידה", -30) == DEFAULT_UNIT_WEIGHT_G

    def test_known_unit_weight(self) -> None:
        assert to_grams(3, "יחידה", 330.0) == pytest.approx(990.0)

    def test_yechida_ignores_density(self) -> None:
        assert to_grams(1, "יחידה", 50.0, 1.42) == 50.0


class TestVolumeUnits:
    def test_litre_with_density(self) -> None:
        """ליטר חלב (1.03 גרם/מ"ל) ≈ 1030 גרם."""
        assert to_grams(1, "ליטר", None, 1.03) == pytest.approx(1030.0)

    def test_teaspoon_with_density(self) -> None:
        assert to_grams(2, "כפית", None, 0.9) == pytest.approx(9.0)

    def test_zero_density_falls_back_to_water(self) -> None:
        assert to_grams(1, "כוס", None, 0) == 240.0

    def test_negative_density_falls_back_to_water(self) -> None:
        assert to_grams(1, "כף", None, -1.0) == 15.0

    def test_ml_and_litre_are_consistent(self) -> None:
        assert to_grams(1, "ליטר", None, 1.2) == pytest.approx(
            to_grams(1000, 'מ"ל', None, 1.2)
        )


class TestSupportedUnits:
    def test_all_supported_units_convert(self) -> None:
        for unit in SUPPORTED_UNITS:
            assert to_grams(1, unit) > 0

    def test_supported_units_cover_conversion_table(self) -> None:
        """Every unit in the table plus יחידה is advertised as supported."""
        expected = {"גרם", "קילוגרם", 'מ"ל', "ליטר", "כף", "כפית", "כוס", "יחידה"}
        assert set(SUPPORTED_UNITS) == expected
