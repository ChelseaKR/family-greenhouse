"""Pure helpers over the task rows the API returns. No Home Assistant imports
beyond the clock, so they are easy to test."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from homeassistant.util import dt as dt_util

_TYPE_VERBS = {
    "water": "Water",
    "fertilize": "Fertilize",
    "prune": "Prune",
    "repot": "Repot",
}


def due_at(task: dict[str, Any]) -> datetime | None:
    """The task's `nextDue` as an aware datetime, or None when unreadable."""
    raw = task.get("nextDue")
    if not isinstance(raw, str):
        return None
    return dt_util.parse_datetime(raw)


def due_date(task: dict[str, Any]) -> date | None:
    """The local calendar day the task is due on."""
    when = due_at(task)
    return dt_util.as_local(when).date() if when else None


def task_label(task: dict[str, Any]) -> str:
    """"Water Monstera", the way the app names a task."""
    kind = task.get("type")
    if kind == "custom":
        verb = task.get("customType") or "Care for"
    else:
        verb = _TYPE_VERBS.get(kind, "Care for")
    plant = task.get("plantName") or "a plant"
    return f"{verb} {plant}"


def due_today(tasks: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    """Tasks due on `today`, not earlier."""
    return [t for t in tasks if due_date(t) == today]


def overdue(tasks: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    """Tasks whose due day has passed."""
    return [t for t in tasks if (d := due_date(t)) is not None and d < today]


def sorted_by_due(tasks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Tasks with a readable due time, soonest first."""
    dated = [(due_at(t), t) for t in tasks]
    return [t for when, t in sorted(((w, t) for w, t in dated if w), key=lambda p: p[0])]
