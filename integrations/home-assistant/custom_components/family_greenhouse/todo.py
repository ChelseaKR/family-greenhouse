"""A to-do list of the plant care due in the next week.

Checking an item off completes the task in Family Greenhouse, which needs an
API key with the `write:tasks` scope. A read-only key still gets the list.
"""

from __future__ import annotations

from datetime import timedelta

from homeassistant.components.todo import (
    TodoItem,
    TodoItemStatus,
    TodoListEntity,
    TodoListEntityFeature,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import dt as dt_util

from .api import FamilyGreenhouseError, MissingScopeError, PlanRequiredError
from .const import DOMAIN, TODO_HORIZON_DAYS
from .coordinator import FamilyGreenhouseConfigEntry, FamilyGreenhouseCoordinator
from .sensor import device_info
from .tasks import due_date, sorted_by_due, task_label


async def async_setup_entry(
    hass: HomeAssistant,
    entry: FamilyGreenhouseConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the household's plant-care list."""
    async_add_entities([PlantCareTodoList(entry.runtime_data, entry)])


class PlantCareTodoList(CoordinatorEntity[FamilyGreenhouseCoordinator], TodoListEntity):
    """Overdue tasks and tasks due within the horizon, soonest first."""

    _attr_has_entity_name = True
    _attr_translation_key = "plant_care"
    _attr_supported_features = TodoListEntityFeature.UPDATE_TODO_ITEM

    def __init__(
        self, coordinator: FamilyGreenhouseCoordinator, entry: FamilyGreenhouseConfigEntry
    ) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{entry.unique_id or entry.entry_id}_plant_care"
        self._attr_device_info = device_info(entry)

    @property
    def todo_items(self) -> list[TodoItem]:
        horizon = dt_util.now().date() + timedelta(days=TODO_HORIZON_DAYS)
        items: list[TodoItem] = []
        for task in sorted_by_due(self.coordinator.data.tasks):
            day = due_date(task)
            task_id = task.get("id")
            if day is None or day > horizon or not isinstance(task_id, str):
                continue
            items.append(
                TodoItem(
                    uid=task_id,
                    summary=task_label(task),
                    status=TodoItemStatus.NEEDS_ACTION,
                    due=day,
                    description=task.get("notes") or None,
                )
            )
        return items

    async def async_update_todo_item(self, item: TodoItem) -> None:
        """Complete the task when its item is checked off. Nothing else is editable."""
        if item.status != TodoItemStatus.COMPLETED:
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="only_completion"
            )
        task = next(
            (t for t in self.coordinator.data.tasks if t.get("id") == item.uid), None
        )
        if task is None:
            raise HomeAssistantError(translation_domain=DOMAIN, translation_key="task_gone")
        try:
            # Echo the nextDue we read, so a retry of the same occurrence is a
            # no-op on the server instead of a second completion.
            await self.coordinator.client.complete_task(item.uid, task.get("nextDue"))
        except MissingScopeError as err:
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="write_scope_required"
            ) from err
        except PlanRequiredError as err:
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="write_plan_required"
            ) from err
        except FamilyGreenhouseError as err:
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="complete_failed",
                translation_placeholders={"error": str(err)},
            ) from err
        await self.coordinator.async_request_refresh()
