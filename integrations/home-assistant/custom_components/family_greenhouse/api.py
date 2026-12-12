"""A small client for the Family Greenhouse public API (v1).

The contract is docs/public-api.md in the Family Greenhouse repository. Only
the routes this integration uses are wrapped.
"""

from __future__ import annotations

import asyncio
import re
from typing import Any

import aiohttp

REQUEST_TIMEOUT_SECONDS = 20

_NAMES_A_PLAN = re.compile(r"\bplan\b", re.IGNORECASE)


class FamilyGreenhouseError(Exception):
    """The API could not be reached or answered with an error."""


class InvalidKeyError(FamilyGreenhouseError):
    """401: the key is missing, wrong or revoked."""


class MissingScopeError(FamilyGreenhouseError):
    """403: the key is valid but lacks the scope the route needs."""


class PlanRequiredError(FamilyGreenhouseError):
    """The household's plan does not include what was asked for.

    The API answers 402 when a key is issued on a plan without API access,
    and 403 with a message naming the plan when an existing key is used after
    the household has moved to a plan that no longer includes it.
    """


class RateLimitedError(FamilyGreenhouseError):
    """429: over the per-key or per-IP limit."""


async def _error_message(response: aiohttp.ClientResponse) -> str:
    """The `message` of an error body, or "" when there is none to read."""
    try:
        body = await response.json(content_type=None)
    except (aiohttp.ClientError, ValueError):
        return ""
    message = body.get("message") if isinstance(body, dict) else None
    return message if isinstance(message, str) else ""


class FamilyGreenhouseClient:
    """Talks to one household through one API key."""

    def __init__(self, session: aiohttp.ClientSession, base_url: str, api_key: str) -> None:
        self._session = session
        self._base = f"{base_url.rstrip('/')}/api/v1"
        self._headers = {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}

    async def _request(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        try:
            async with asyncio.timeout(REQUEST_TIMEOUT_SECONDS):
                async with self._session.request(
                    method, f"{self._base}{path}", headers=self._headers, json=body
                ) as response:
                    if response.status == 401:
                        raise InvalidKeyError("The API key was refused")
                    if response.status == 402:
                        raise PlanRequiredError("The household's plan does not include API access")
                    if response.status == 403:
                        # Two different refusals share this status. A missing
                        # scope is fixed by a new key; a plan refusal is not,
                        # and telling someone to re-issue a key that will be
                        # refused again sends them in a circle.
                        # The WORD "plan": a scope refusal names scopes such
                        # as read:plants, which contains those four letters.
                        if _NAMES_A_PLAN.search(await _error_message(response)):
                            raise PlanRequiredError(
                                "The household's plan does not include this API access"
                            )
                        raise MissingScopeError(f"The API key lacks the scope for {method} {path}")
                    if response.status == 429:
                        raise RateLimitedError("The API rate limit was reached")
                    if response.status >= 400:
                        raise FamilyGreenhouseError(
                            f"{method} {path} answered {response.status}"
                        )
                    return await response.json()
        except (aiohttp.ClientError, TimeoutError) as err:
            raise FamilyGreenhouseError(f"Could not reach Family Greenhouse: {err}") from err

    async def get_me(self) -> dict[str, Any]:
        """Identity of the key: `{householdId, apiVersion}`. Needs no scope."""
        return await self._request("GET", "/me")

    async def get_tasks(self) -> list[dict[str, Any]]:
        """Every task in the household. Needs `read:tasks`."""
        return await self._request("GET", "/tasks")

    async def get_plants(self) -> list[dict[str, Any]]:
        """Every plant in the household. Needs `read:plants`."""
        return await self._request("GET", "/plants")

    async def complete_task(self, task_id: str, expected_next_due: str | None) -> dict[str, Any]:
        """Mark a task done now. Needs `write:tasks`.

        `expected_next_due` is the `nextDue` this integration last read for the
        task. The API uses it to make a retry of the same occurrence a no-op, so
        a lost response cannot advance a recurring task twice.
        """
        body: dict[str, Any] = {"notes": "Completed from Home Assistant"}
        if expected_next_due:
            body["expectedNextDue"] = expected_next_due
        return await self._request("POST", f"/tasks/{task_id}/complete", body)
