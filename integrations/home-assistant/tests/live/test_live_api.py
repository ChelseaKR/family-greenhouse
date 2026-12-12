"""The integration against a real Family Greenhouse API, not mocked HTTP.

Skipped unless these are set (see README, "Run against a real API"):

    FG_LIVE_BASE        the API address, for example http://localhost:4000
    FG_LIVE_WRITE_KEY   a key with read:tasks, read:plants and write:tasks
    FG_LIVE_READ_KEY    a key with read:tasks only
    FG_LIVE_HOUSEHOLD   the household both keys belong to

The household needs at least one task due today. One of them is completed by
this run, so point it at a household you made for the purpose.
"""

from __future__ import annotations

import os
from urllib.parse import urlparse

import pytest
import pytest_socket

from custom_components.family_greenhouse.const import CONF_BASE_URL, DOMAIN
from homeassistant.config_entries import SOURCE_USER, ConfigEntryState
from homeassistant.const import CONF_API_KEY, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError

BASE = os.environ.get("FG_LIVE_BASE", "")
WRITE_KEY = os.environ.get("FG_LIVE_WRITE_KEY", "")
READ_KEY = os.environ.get("FG_LIVE_READ_KEY", "")
HOUSEHOLD = os.environ.get("FG_LIVE_HOUSEHOLD", "")

pytestmark = pytest.mark.skipif(
    not (BASE and WRITE_KEY and READ_KEY and HOUSEHOLD),
    reason="FG_LIVE_* is not set; these tests need a running API",
)

TODO = "todo.family_greenhouse_plant_care"


@pytest.fixture(autouse=True)
def _real_network(socket_enabled):
    """Let this module, and only this module, open sockets to the API host."""
    host = urlparse(BASE).hostname or "localhost"
    pytest_socket.socket_allow_hosts([host, "127.0.0.1", "localhost", "::1"])
    yield


async def _connect(hass: HomeAssistant, key: str):
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_USER})
    return await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_API_KEY: key, CONF_BASE_URL: BASE}
    )


async def _items(hass: HomeAssistant) -> list[dict]:
    result = await hass.services.async_call(
        "todo", "get_items", {"entity_id": TODO}, blocking=True, return_response=True
    )
    return result[TODO]["items"]


async def test_a_wrong_key_is_refused_by_the_real_api(hass: HomeAssistant) -> None:
    result = await _connect(hass, "fg_" + "0" * 48)
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": "invalid_auth"}


async def test_a_tasks_only_key_connects_and_reports_plants_as_unknown(
    hass: HomeAssistant,
) -> None:
    result = await _connect(hass, READ_KEY)
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["result"].unique_id == HOUSEHOLD
    await hass.async_block_till_done()

    assert result["result"].state is ConfigEntryState.LOADED
    assert hass.states.get("sensor.family_greenhouse_active_plants").state == STATE_UNKNOWN
    assert int(hass.states.get("sensor.family_greenhouse_tasks_due_today").state) >= 1

    # And it cannot complete a task: the real API's 403 is read as a scope problem.
    item = (await _items(hass))[0]
    with pytest.raises(HomeAssistantError) as raised:
        await hass.services.async_call(
            "todo",
            "update_item",
            {"entity_id": TODO, "item": item["uid"], "status": "completed"},
            blocking=True,
        )
    assert raised.value.translation_key == "write_scope_required"


async def test_a_write_key_completes_a_task_and_the_list_follows(hass: HomeAssistant) -> None:
    result = await _connect(hass, WRITE_KEY)
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    assert int(hass.states.get("sensor.family_greenhouse_active_plants").state) >= 1
    before = await _items(hass)
    assert before, "the household needs a task due within a week"
    target = before[0]

    await hass.services.async_call(
        "todo",
        "update_item",
        {"entity_id": TODO, "item": target["uid"], "status": "completed"},
        blocking=True,
    )
    await hass.async_block_till_done()

    after = {i["uid"]: i for i in await _items(hass)}
    # Either the task moved past the 7-day horizon, or its due day moved on.
    assert target["uid"] not in after or after[target["uid"]]["due"] > target["due"]
