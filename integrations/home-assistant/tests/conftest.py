"""Shared fixtures."""

from __future__ import annotations

from typing import Any

import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.family_greenhouse.const import CONF_BASE_URL, DOMAIN
from homeassistant.const import CONF_API_KEY

BASE = "https://api.example.invalid"
API = f"{BASE}/api/v1"
KEY = "fg_" + "0" * 48
HOUSEHOLD = "hh-123"

# "Now" in every test is 2026-12-11 10:00 in Los Angeles (18:00 UTC).
NOW = "2026-12-11T18:00:00+00:00"


def task(task_id: str, plant: str, next_due: str, kind: str = "water", **extra: Any) -> dict:
    """A task row shaped like GET /api/v1/tasks returns it."""
    return {
        "id": task_id,
        "householdId": HOUSEHOLD,
        "plantId": f"plant-{task_id}",
        "plantName": plant,
        "type": kind,
        "customType": None,
        "frequency": 7,
        "lastCompleted": None,
        "nextDue": next_due,
        "assignedTo": None,
        "assignedToName": None,
        "notes": None,
        **extra,
    }


TASKS = [
    task("t-overdue", "Monstera", "2026-12-09T20:00:00.000Z"),
    # 07:30 UTC on the 12th is 23:30 on the 11th in Los Angeles: due TODAY
    # locally, though its UTC date is tomorrow.
    task("t-today", "Snake plant", "2026-12-12T07:30:00.000Z", kind="fertilize"),
    task("t-soon", "Boston fern", "2026-12-14T20:00:00.000Z", kind="custom", customType="Mist"),
    task("t-later", "Pothos", "2026-12-30T20:00:00.000Z", kind="prune"),
]

PLANTS = [
    {"id": "p1", "name": "Monstera", "status": "active"},
    {"id": "p2", "name": "Snake plant", "status": "active"},
    {"id": "p3", "name": "Old fern", "status": "died"},
    # Legacy rows carry no status and count as active.
    {"id": "p4", "name": "Pothos"},
]


@pytest.fixture(autouse=True)
def _enable_custom_integrations(enable_custom_integrations: None) -> None:
    """Let Home Assistant load the integration from custom_components/."""


@pytest.fixture
def entry() -> MockConfigEntry:
    return MockConfigEntry(
        domain=DOMAIN,
        unique_id=HOUSEHOLD,
        title="Family Greenhouse",
        data={CONF_BASE_URL: BASE, CONF_API_KEY: KEY},
    )
