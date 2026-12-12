"""Sensors and the to-do list, against a fixed clock in a non-UTC zone."""

from __future__ import annotations

import pytest
from pytest_homeassistant_custom_component.test_util.aiohttp import AiohttpClientMocker

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

from .conftest import API, NOW, PLANTS, TASKS

TODO = "todo.family_greenhouse_plant_care"


@pytest.fixture
async def loaded(hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, entry, freezer):
    """The integration set up with tasks and plants readable."""
    await hass.config.async_set_time_zone("America/Los_Angeles")
    freezer.move_to(NOW)
    aioclient_mock.get(f"{API}/tasks", json=TASKS)
    aioclient_mock.get(f"{API}/plants", json=PLANTS)
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_counts_use_the_local_day_not_the_utc_one(hass: HomeAssistant, loaded) -> None:
    today = hass.states.get("sensor.family_greenhouse_tasks_due_today")
    # "t-today" is due 23:30 local on the 11th, which is the 12th in UTC.
    assert today.state == "1"
    assert today.attributes["tasks"] == ["Fertilize Snake plant"]
    assert today.attributes["tasks_truncated"] is False

    late = hass.states.get("sensor.family_greenhouse_overdue_tasks")
    assert late.state == "1"
    assert late.attributes["tasks"] == ["Water Monstera"]


async def test_next_due_is_the_soonest_task_even_when_overdue(
    hass: HomeAssistant, loaded
) -> None:
    upcoming = hass.states.get("sensor.family_greenhouse_next_task_due")
    assert upcoming.state == "2026-12-09T20:00:00+00:00"
    assert upcoming.attributes["tasks"] == ["Water Monstera"]


async def test_plant_count_leaves_out_plants_that_are_gone(hass: HomeAssistant, loaded) -> None:
    # Two active, one with no status (legacy, active), one that died.
    assert hass.states.get("sensor.family_greenhouse_active_plants").state == "3"


async def test_a_tasks_only_key_reports_plants_as_unknown_not_zero(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, entry
) -> None:
    aioclient_mock.get(f"{API}/tasks", json=TASKS)
    # The API's real wording. It contains the letters "plan" inside
    # "read:plants", which must not be read as a refusal about the PLAN: a
    # run against a real API caught exactly that, with the entry failing to
    # set up for every tasks-only key.
    aioclient_mock.get(
        f"{API}/plants",
        status=403,
        json={"message": "This API key is missing the required scope: read:plants"},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.LOADED
    assert hass.states.get("sensor.family_greenhouse_active_plants").state == STATE_UNKNOWN


@pytest.mark.parametrize("status", [401, 402, 403])
async def test_a_refused_key_asks_for_a_new_one(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, entry, status: int
) -> None:
    aioclient_mock.get(f"{API}/tasks", status=status, json={})
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert any(flow["context"]["source"] == "reauth" for flow in entry.async_get_active_flows(hass, {"reauth"}))


async def test_an_outage_is_retried_not_treated_as_a_bad_key(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, entry
) -> None:
    aioclient_mock.get(f"{API}/tasks", status=503, json={})
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)

    assert entry.state is ConfigEntryState.SETUP_RETRY


async def _items(hass: HomeAssistant) -> list[dict]:
    result = await hass.services.async_call(
        "todo", "get_items", {"entity_id": TODO}, blocking=True, return_response=True
    )
    return result[TODO]["items"]


async def test_the_list_holds_overdue_and_the_next_week_soonest_first(
    hass: HomeAssistant, loaded
) -> None:
    items = await _items(hass)
    assert [i["summary"] for i in items] == [
        "Water Monstera",
        "Fertilize Snake plant",
        "Mist Boston fern",
    ]
    # Local due days. The Pothos task, 19 days out, is past the horizon.
    assert [i["due"] for i in items] == ["2026-12-09", "2026-12-11", "2026-12-14"]
    assert hass.states.get(TODO).state == "3"


async def test_checking_an_item_completes_that_occurrence(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, loaded
) -> None:
    aioclient_mock.post(f"{API}/tasks/t-today/complete", json=TASKS[1])
    before = len(aioclient_mock.mock_calls)

    await hass.services.async_call(
        "todo",
        "update_item",
        {"entity_id": TODO, "item": "t-today", "status": "completed"},
        blocking=True,
    )
    await hass.async_block_till_done()

    posts = [c for c in aioclient_mock.mock_calls[before:] if c[0] == "POST"]
    assert len(posts) == 1
    # The nextDue that was read is echoed, so a retry cannot advance it twice.
    assert posts[0][2] == {
        "notes": "Completed from Home Assistant",
        "expectedNextDue": "2026-12-12T07:30:00.000Z",
    }
    # And the list is read again afterwards.
    assert any(c[0] == "GET" and str(c[1]).endswith("/tasks") for c in aioclient_mock.mock_calls[before:])


async def test_a_read_only_key_is_told_which_scope_it_lacks(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, loaded
) -> None:
    aioclient_mock.post(f"{API}/tasks/t-today/complete", status=403, json={})

    with pytest.raises(HomeAssistantError) as raised:
        await hass.services.async_call(
            "todo",
            "update_item",
            {"entity_id": TODO, "item": "t-today", "status": "completed"},
            blocking=True,
        )
    assert raised.value.translation_key == "write_scope_required"


async def test_a_plan_refusal_is_not_reported_as_a_missing_scope(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, loaded
) -> None:
    # The API answers 403 for both. Only the message tells them apart, and a
    # new key would not fix this one.
    aioclient_mock.post(
        f"{API}/tasks/t-today/complete",
        status=403,
        json={
            "message": "Changing tasks through the API requires the Greenhouse plan. This key can still read."
        },
    )

    with pytest.raises(HomeAssistantError) as raised:
        await hass.services.async_call(
            "todo",
            "update_item",
            {"entity_id": TODO, "item": "t-today", "status": "completed"},
            blocking=True,
        )
    assert raised.value.translation_key == "write_plan_required"


async def test_a_downgraded_household_is_asked_to_reconnect_not_to_fix_scopes(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, entry
) -> None:
    aioclient_mock.get(
        f"{API}/tasks",
        status=403,
        json={
            "message": "API access requires the Greenhouse plan. This household has downgraded — upgrade to keep using this key."
        },
    )
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert "plan" in (entry.reason or "").lower()
    assert "scope" not in (entry.reason or "").lower()


async def test_renaming_an_item_is_refused_and_sends_nothing(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker, loaded
) -> None:
    before = len(aioclient_mock.mock_calls)
    with pytest.raises(HomeAssistantError) as raised:
        await hass.services.async_call(
            "todo",
            "update_item",
            {"entity_id": TODO, "item": "t-today", "rename": "Something else"},
            blocking=True,
        )
    assert raised.value.translation_key == "only_completion"
    assert not [c for c in aioclient_mock.mock_calls[before:] if c[0] == "POST"]
