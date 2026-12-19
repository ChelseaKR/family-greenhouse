"""Polls the Family Greenhouse API and shares one snapshot with every entity."""

from __future__ import annotations

from dataclasses import dataclass, field
import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .api import (
    FamilyGreenhouseClient,
    FamilyGreenhouseError,
    InvalidKeyError,
    MissingScopeError,
    PlanRequiredError,
)
from .const import DOMAIN, UPDATE_INTERVAL

_LOGGER = logging.getLogger(__name__)

type FamilyGreenhouseConfigEntry = ConfigEntry[FamilyGreenhouseCoordinator]


@dataclass
class Snapshot:
    """One poll's worth of data.

    `plants` is None, not an empty list, when the key cannot read plants. An
    empty list would say "this household has no plants", which is a different
    fact from "this key was not allowed to look".
    """

    tasks: list[dict[str, Any]] = field(default_factory=list)
    plants: list[dict[str, Any]] | None = None


class FamilyGreenhouseCoordinator(DataUpdateCoordinator[Snapshot]):
    """Fetches tasks (required) and plants (when the key allows it)."""

    config_entry: FamilyGreenhouseConfigEntry

    def __init__(
        self,
        hass: HomeAssistant,
        entry: FamilyGreenhouseConfigEntry,
        client: FamilyGreenhouseClient,
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=UPDATE_INTERVAL,
        )
        self.client = client

    async def _async_update_data(self) -> Snapshot:
        try:
            tasks = await self.client.get_tasks()
        except (InvalidKeyError, PlanRequiredError) as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except MissingScopeError as err:
            raise ConfigEntryAuthFailed(
                "The API key needs the read:tasks scope"
            ) from err
        except FamilyGreenhouseError as err:
            raise UpdateFailed(str(err)) from err

        plants: list[dict[str, Any]] | None
        try:
            plants = await self.client.get_plants()
        except MissingScopeError:
            # A tasks-only key is a legitimate, narrower grant.
            plants = None
        except (InvalidKeyError, PlanRequiredError) as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except FamilyGreenhouseError as err:
            raise UpdateFailed(str(err)) from err

        return Snapshot(tasks=tasks, plants=plants)
