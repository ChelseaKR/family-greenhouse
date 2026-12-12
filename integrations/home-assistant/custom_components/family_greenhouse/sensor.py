"""Sensors: how much plant care is due, and when the next task falls."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import dt as dt_util

from .const import DOMAIN, MAX_LISTED_TASKS
from .coordinator import FamilyGreenhouseConfigEntry, FamilyGreenhouseCoordinator, Snapshot
from .tasks import due_at, due_today, overdue, sorted_by_due, task_label


@dataclass(frozen=True, kw_only=True)
class FamilyGreenhouseSensorDescription(SensorEntityDescription):
    """A sensor and how to read its value out of a snapshot."""

    value_fn: Callable[[Snapshot], int | datetime | None]
    tasks_fn: Callable[[Snapshot], list[dict[str, Any]]] | None = None


def _today():
    return dt_util.now().date()


def _next_due(snapshot: Snapshot) -> datetime | None:
    ordered = sorted_by_due(snapshot.tasks)
    return due_at(ordered[0]) if ordered else None


def _plant_count(snapshot: Snapshot) -> int | None:
    # None (unknown), never 0, when the key may not read plants.
    if snapshot.plants is None:
        return None
    return sum(1 for p in snapshot.plants if p.get("status", "active") == "active")


SENSORS: tuple[FamilyGreenhouseSensorDescription, ...] = (
    FamilyGreenhouseSensorDescription(
        key="tasks_due_today",
        translation_key="tasks_due_today",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda s: len(due_today(s.tasks, _today())),
        tasks_fn=lambda s: due_today(s.tasks, _today()),
    ),
    FamilyGreenhouseSensorDescription(
        key="tasks_overdue",
        translation_key="tasks_overdue",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda s: len(overdue(s.tasks, _today())),
        tasks_fn=lambda s: overdue(s.tasks, _today()),
    ),
    FamilyGreenhouseSensorDescription(
        key="next_task_due",
        translation_key="next_task_due",
        device_class=SensorDeviceClass.TIMESTAMP,
        value_fn=_next_due,
        tasks_fn=lambda s: sorted_by_due(s.tasks)[:1],
    ),
    FamilyGreenhouseSensorDescription(
        key="active_plants",
        translation_key="active_plants",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_plant_count,
    ),
)


def device_info(entry: FamilyGreenhouseConfigEntry) -> DeviceInfo:
    """One service device per household, shared by every entity."""
    return DeviceInfo(
        identifiers={(DOMAIN, entry.unique_id or entry.entry_id)},
        name="Family Greenhouse",
        manufacturer="Family Greenhouse",
        entry_type=DeviceEntryType.SERVICE,
    )


async def async_setup_entry(
    hass: HomeAssistant,
    entry: FamilyGreenhouseConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the household's sensors."""
    coordinator = entry.runtime_data
    async_add_entities(FamilyGreenhouseSensor(coordinator, entry, d) for d in SENSORS)


class FamilyGreenhouseSensor(CoordinatorEntity[FamilyGreenhouseCoordinator], SensorEntity):
    """One figure about the household's plant care."""

    _attr_has_entity_name = True
    entity_description: FamilyGreenhouseSensorDescription

    def __init__(
        self,
        coordinator: FamilyGreenhouseCoordinator,
        entry: FamilyGreenhouseConfigEntry,
        description: FamilyGreenhouseSensorDescription,
    ) -> None:
        super().__init__(coordinator)
        self.entity_description = description
        self._attr_unique_id = f"{entry.unique_id or entry.entry_id}_{description.key}"
        self._attr_device_info = device_info(entry)

    @property
    def native_value(self) -> int | datetime | None:
        return self.entity_description.value_fn(self.coordinator.data)

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        tasks_fn = self.entity_description.tasks_fn
        if tasks_fn is None:
            return None
        tasks = tasks_fn(self.coordinator.data)
        return {
            "tasks": [task_label(t) for t in tasks[:MAX_LISTED_TASKS]],
            # Says so when the list was cut, so a short list is never read as
            # the whole of it.
            "tasks_truncated": len(tasks) > MAX_LISTED_TASKS,
        }
