"""The Family Greenhouse integration."""

from __future__ import annotations

from homeassistant.const import CONF_API_KEY, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import FamilyGreenhouseClient
from .const import CONF_BASE_URL
from .coordinator import FamilyGreenhouseConfigEntry, FamilyGreenhouseCoordinator

PLATFORMS: list[Platform] = [Platform.SENSOR, Platform.TODO]


async def async_setup_entry(hass: HomeAssistant, entry: FamilyGreenhouseConfigEntry) -> bool:
    """Set up one household from a config entry."""
    client = FamilyGreenhouseClient(
        async_get_clientsession(hass), entry.data[CONF_BASE_URL], entry.data[CONF_API_KEY]
    )
    coordinator = FamilyGreenhouseCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: FamilyGreenhouseConfigEntry) -> bool:
    """Unload a config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
