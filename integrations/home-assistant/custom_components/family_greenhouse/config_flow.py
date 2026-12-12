"""Config flow: an API base URL and one API key."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.const import CONF_API_KEY
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import (
    FamilyGreenhouseClient,
    FamilyGreenhouseError,
    InvalidKeyError,
    MissingScopeError,
    NotGreenhouseError,
)
from .const import CONF_BASE_URL, DEFAULT_BASE_URL, DOMAIN


class FamilyGreenhouseConfigFlow(ConfigFlow, domain=DOMAIN):
    """Handle a config flow for Family Greenhouse."""

    VERSION = 1

    async def _validate(self, base_url: str, api_key: str) -> tuple[str | None, dict[str, str]]:
        """Return (household id, errors) for the given credentials."""
        client = FamilyGreenhouseClient(async_get_clientsession(self.hass), base_url, api_key)
        try:
            me = await client.get_me()
            # /me needs no scope, so a key that passes it can still be unable
            # to read tasks. Ask for the thing every entity here depends on.
            await client.get_tasks()
        except InvalidKeyError:
            return None, {"base": "invalid_auth"}
        except NotGreenhouseError:
            return None, {"base": "plan_required"}
        except MissingScopeError:
            return None, {"base": "missing_scope"}
        except FamilyGreenhouseError:
            return None, {"base": "cannot_connect"}
        household_id = me.get("householdId") if isinstance(me, dict) else None
        if not isinstance(household_id, str) or not household_id:
            return None, {"base": "cannot_connect"}
        return household_id, {}

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Ask for the key, check it, and create the entry."""
        errors: dict[str, str] = {}
        if user_input is not None:
            base_url = user_input[CONF_BASE_URL].strip().rstrip("/")
            api_key = user_input[CONF_API_KEY].strip()
            household_id, errors = await self._validate(base_url, api_key)
            if household_id is not None:
                await self.async_set_unique_id(household_id)
                self._abort_if_unique_id_configured()
                return self.async_create_entry(
                    title="Family Greenhouse",
                    data={CONF_BASE_URL: base_url, CONF_API_KEY: api_key},
                )
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_API_KEY): str,
                    vol.Required(CONF_BASE_URL, default=DEFAULT_BASE_URL): str,
                }
            ),
            errors=errors,
        )

    async def async_step_reauth(self, entry_data: Mapping[str, Any]) -> ConfigFlowResult:
        """The stored key stopped working (revoked, or the plan changed)."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for a replacement key for the same household."""
        errors: dict[str, str] = {}
        entry = self._get_reauth_entry()
        if user_input is not None:
            api_key = user_input[CONF_API_KEY].strip()
            household_id, errors = await self._validate(entry.data[CONF_BASE_URL], api_key)
            if household_id is not None:
                await self.async_set_unique_id(household_id)
                # A key for a different household would silently repoint every
                # entity at someone else's plants.
                self._abort_if_unique_id_mismatch(reason="wrong_household")
                return self.async_update_reload_and_abort(
                    entry, data_updates={CONF_API_KEY: api_key}
                )
        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema({vol.Required(CONF_API_KEY): str}),
            errors=errors,
        )
