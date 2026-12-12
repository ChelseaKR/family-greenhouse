"""The config flow accepts a working key and names each way one can fail."""

from __future__ import annotations

import pytest
from pytest_homeassistant_custom_component.test_util.aiohttp import AiohttpClientMocker

from custom_components.family_greenhouse.const import CONF_BASE_URL, DOMAIN
from homeassistant.config_entries import SOURCE_USER
from homeassistant.const import CONF_API_KEY
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from .conftest import API, BASE, HOUSEHOLD, KEY, TASKS

USER_INPUT = {CONF_API_KEY: f"  {KEY}  ", CONF_BASE_URL: f"{BASE}/"}


async def _submit(hass: HomeAssistant):
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_USER})
    assert result["type"] is FlowResultType.FORM
    return await hass.config_entries.flow.async_configure(result["flow_id"], USER_INPUT)


async def test_a_working_key_creates_the_entry(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker
) -> None:
    aioclient_mock.get(f"{API}/me", json={"householdId": HOUSEHOLD, "apiVersion": "v1"})
    aioclient_mock.get(f"{API}/tasks", json=TASKS)
    aioclient_mock.get(f"{API}/plants", json=[])

    result = await _submit(hass)

    assert result["type"] is FlowResultType.CREATE_ENTRY
    # The pasted key and address are trimmed, and the household is the unique id.
    assert result["data"] == {CONF_BASE_URL: BASE, CONF_API_KEY: KEY}
    assert result["result"].unique_id == HOUSEHOLD
    # The key travels as a bearer token, never in the URL.
    method, url, _, headers = aioclient_mock.mock_calls[0]
    assert headers["Authorization"] == f"Bearer {KEY}"
    assert KEY not in str(url)


@pytest.mark.parametrize(
    ("me_status", "tasks_status", "error"),
    [
        (401, 200, "invalid_auth"),
        (402, 200, "plan_required"),
        # /me needs no scope, so only the tasks read shows a key without read:tasks.
        (200, 403, "missing_scope"),
        (500, 200, "cannot_connect"),
    ],
)
async def test_each_failure_is_named(
    hass: HomeAssistant,
    aioclient_mock: AiohttpClientMocker,
    me_status: int,
    tasks_status: int,
    error: str,
) -> None:
    aioclient_mock.get(f"{API}/me", status=me_status, json={"householdId": HOUSEHOLD})
    aioclient_mock.get(f"{API}/tasks", status=tasks_status, json=[])

    result = await _submit(hass)

    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": error}
    assert hass.config_entries.async_entries(DOMAIN) == []


async def test_a_403_that_names_the_plan_is_a_plan_error_not_a_scope_error(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker
) -> None:
    aioclient_mock.get(f"{API}/me", json={"householdId": HOUSEHOLD, "apiVersion": "v1"})
    aioclient_mock.get(
        f"{API}/tasks",
        status=403,
        json={"message": "API access requires the Garden or Greenhouse plan."},
    )

    result = await _submit(hass)

    assert result["errors"] == {"base": "plan_required"}


async def test_an_answer_without_a_household_is_not_accepted(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker
) -> None:
    aioclient_mock.get(f"{API}/me", json={"apiVersion": "v1"})
    aioclient_mock.get(f"{API}/tasks", json=[])

    result = await _submit(hass)

    assert result["errors"] == {"base": "cannot_connect"}


async def test_the_same_household_cannot_be_added_twice(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, entry
) -> None:
    entry.add_to_hass(hass)
    aioclient_mock.get(f"{API}/me", json={"householdId": HOUSEHOLD, "apiVersion": "v1"})
    aioclient_mock.get(f"{API}/tasks", json=TASKS)

    result = await _submit(hass)

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"


async def test_reauth_refuses_a_key_for_another_household(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, entry
) -> None:
    entry.add_to_hass(hass)
    aioclient_mock.get(f"{API}/me", json={"householdId": "hh-other", "apiVersion": "v1"})
    aioclient_mock.get(f"{API}/tasks", json=[])

    result = await entry.start_reauth_flow(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_API_KEY: "fg_" + "1" * 48}
    )

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "wrong_household"
    assert entry.data[CONF_API_KEY] == KEY
