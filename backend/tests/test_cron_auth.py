"""Cron endpoints accept X-Cron-Secret and Vercel's Authorization: Bearer header."""

from __future__ import annotations

import dataclasses

import pytest
from fastapi import HTTPException

from app.api.routes import push

SECRET = "s3cret-value"


@pytest.fixture
def secret(monkeypatch):
    monkeypatch.setattr(push, "settings", dataclasses.replace(push.settings, cron_secret=SECRET))


def test_open_when_secret_not_configured(monkeypatch):
    monkeypatch.setattr(push, "settings", dataclasses.replace(push.settings, cron_secret=""))
    assert push._require_cron(None, None) is None


def test_accepts_x_cron_secret(secret):
    assert push._require_cron(SECRET, None) is None


def test_accepts_vercel_bearer(secret):
    assert push._require_cron(None, f"Bearer {SECRET}") is None


def test_bearer_scheme_is_case_insensitive(secret):
    assert push._require_cron(None, f"bearer {SECRET}") is None


@pytest.mark.parametrize(
    "x_secret,auth",
    [
        (None, None),
        ("wrong", None),
        (None, "Bearer wrong"),
        (None, SECRET),  # missing the Bearer scheme
        (None, f"Basic {SECRET}"),
        (None, "Bearer "),
        ("", ""),
    ],
)
def test_rejects_bad_credentials(secret, x_secret, auth):
    with pytest.raises(HTTPException) as exc:
        push._require_cron(x_secret, auth)
    assert exc.value.status_code == 401


def test_endpoint_end_to_end_with_bearer(secret):
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app)
    path = "/push/cron/weekly-summary"
    r_bad = c.get(path)
    assert r_bad.status_code == 401
    r_ok = c.get(path, headers={"Authorization": f"Bearer {SECRET}"})
    assert r_ok.status_code == 200
    r_hdr = c.get(path, headers={"X-Cron-Secret": SECRET})
    assert r_hdr.status_code == 200
