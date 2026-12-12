# Family Greenhouse for Home Assistant

A Home Assistant custom integration that reads a household's plant care from the
Family Greenhouse [public API](../../docs/public-api.md) and, if you allow it, checks
tasks off.

It gives you:

| Entity                  | What it is                                                                |
| ----------------------- | ------------------------------------------------------------------------- |
| Sensor: tasks due today | How many tasks fall on today's date in Home Assistant's time zone         |
| Sensor: overdue tasks   | How many tasks are past their due day                                     |
| Sensor: next task due   | When the soonest task is due (a timestamp, which may be in the past)      |
| Sensor: active plants   | How many plants are active. Unknown if the key cannot read plants         |
| To-do list: plant care  | Overdue tasks and tasks due in the next 7 days. Checking one completes it |

The count sensors list the task names ("Water Monstera") as an attribute, up to 25.

## What you need

- A household on a paid plan that includes API keys. **Settings → API keys** in Family
  Greenhouse says which plan that is, and which plan a key that can complete tasks needs.
- To be an **admin** of the household. Only admins can create keys.
- An API key from **Settings → API keys** with these scopes:
  - `read:tasks`: required.
  - `read:plants`: optional, for the plant count.
  - `write:tasks`: optional, only if you want to complete tasks from Home Assistant.
    A key with this scope can change your household's schedule, so give this
    integration its own key and revoke it if you stop using it.

## Install

This integration lives inside the Family Greenhouse repository, so it cannot be added
to HACS as a custom repository (HACS expects `custom_components/` at the top of a
repository). Install it by hand:

1. Copy `integrations/home-assistant/custom_components/family_greenhouse` into the
   `custom_components` folder of your Home Assistant configuration.
2. Restart Home Assistant.
3. Go to **Settings → Devices & services → Add integration** and choose
   **Family Greenhouse**.
4. Paste the API key. Leave the API address alone unless you run your own copy.

## How it behaves

- It polls every 5 minutes, two requests each time. The API allows 60 requests a
  minute per key and route.
- "Today" and "overdue" use the local calendar day in Home Assistant's time zone.
- Completing a task sends the due time the integration last read for it. If the
  response is lost and Home Assistant retries, the API treats the retry as the same
  occurrence and does not advance the task twice.
- Tasks completed here appear in the household's activity feed under the API key's
  label, not under a person's name.
- If the key is revoked, or the household moves to a plan without API keys, Home
  Assistant asks for a new key. A key for a different household is refused.
- If the API cannot be reached, the entities become unavailable and the integration
  retries.

## What it does not do

- It does not create, edit or delete tasks or plants. The API has no routes for that.
- It does not read soil sensors or water anything. To complete a watering task when a
  sensor or an irrigation controller says the plant was watered, write a Home
  Assistant automation that calls `todo.update_item` on the plant care list.
- There are no webhooks, so a change made in the app shows up at the next poll.

## Develop

Python 3.13 or newer.

```bash
cd integrations/home-assistant
python3 -m venv .venv
.venv/bin/pip install -r requirements-test.txt
.venv/bin/python -m pytest
```

### Run against a real API

`tests/live/` runs the integration against a running Family Greenhouse API instead of
mocked HTTP. It is skipped unless four variables are set:

```bash
export FG_LIVE_BASE=http://127.0.0.1:4000     # an IP address, not a hostname
export FG_LIVE_WRITE_KEY=fg_...               # read:tasks, read:plants, write:tasks
export FG_LIVE_READ_KEY=fg_...                # read:tasks only
export FG_LIVE_HOUSEHOLD=...                  # the household both keys belong to
.venv/bin/python -m pytest tests/live
```

Use an IP address because Home Assistant's test harness replaces the DNS resolver. The
household needs a task due today, and each run completes one, so use a household made
for this. The local server (`npm --workspace backend run dev`) is enough.

The tests are not part of `npm run verify` or CI yet.
