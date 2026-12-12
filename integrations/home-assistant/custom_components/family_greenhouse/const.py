"""Constants for the Family Greenhouse integration."""

from datetime import timedelta

DOMAIN = "family_greenhouse"

CONF_BASE_URL = "base_url"
DEFAULT_BASE_URL = "https://api.familygreenhouse.net"

# The public API allows 60 requests a minute per key and route
# (docs/public-api.md). One poll is two requests, so five minutes leaves the
# key's budget to whatever else the household runs against it.
UPDATE_INTERVAL = timedelta(minutes=5)

# How far ahead the to-do list looks. Anything due later is not something a
# person standing in the room can act on today.
TODO_HORIZON_DAYS = 7

# Cap on the task names a sensor carries as an attribute, so one large
# household cannot push a state past the recorder's attribute size limit.
MAX_LISTED_TASKS = 25
