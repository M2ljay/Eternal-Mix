"""Release days for Awesome Mix (Core's Canon Events, docs/eternal/CORE-EVENTS.md, "Sources: Music").

Awesome Mix checks the artists the user follows on YouTube Music for new albums and singles. A release
seen for the first time is "Out now": it is pinned first in the speed dial with an "Out now" tag and
Core shows a toast, and after OUT_NOW_DAYS it goes back to normal rotation. A release by one of the
massive artists (Lil Uzi Vert, then Drake: CORE-EVENTS.md's two biggest music events) stays first until
the user takes it off.

Pure logic, no network: ytmusic_service.YouTubeMusicService.get_new_releases fetches the followed
artists' pages and hands the raw ytmusicapi sections here, with today's date.

YouTube Music gives a release's year, never its day, so the release day is the day Awesome Mix first
sees the release. The first check only learns what exists (nothing is Out now), so a catalogue is
never announced as new; afterwards a release counts only if its year is this year or last year (a
re-ordered artist page can surface an old album that was simply not listed before).

Standard library only (datetime, re and typing are in Decky's frozen Python).
"""
from __future__ import annotations

import datetime
import re
from typing import Any, Dict, Iterable, List, Optional, Tuple

STATE_VERSION = 1
OUT_NOW_DAYS = 7
# Normalised artist names (lowercase, single spaces). Order is rank: Uzi above Drake.
MASSIVE_ARTISTS: Tuple[str, ...] = ("lil uzi vert", "drake")
MAX_SEEN = 3000
MAX_ARTISTS = 40
SECTIONS = ("albums", "singles")

_SPACE = re.compile(r"\s+")
_KEY = re.compile(r"^album:[A-Za-z0-9_-]{1,120}$")


def _text(value: Any, limit: int = 300) -> str:
    return _SPACE.sub(" ", str(value or "")).strip()[:limit]


def artist_key(name: Any) -> str:
    """An artist's name as compared: lowercase, punctuation-insensitive, single spaces."""
    return _SPACE.sub(" ", re.sub(r"[^0-9a-z ]+", " ", str(name or "").lower())).strip()


def massive_rank(artist: Any) -> int:
    """0 for the biggest massive artist, 1 for the next, -1 for everyone else."""
    key = artist_key(artist)
    return MASSIVE_ARTISTS.index(key) if key in MASSIVE_ARTISTS else -1


def is_release_key(value: Any) -> bool:
    return isinstance(value, str) and _KEY.match(value) is not None


def _year(value: Any) -> int:
    match = re.search(r"(19|20)\d{2}", str(value or ""))
    return int(match.group(0)) if match else 0


def _thumbnails(value: Any) -> List[Dict[str, Any]]:
    images = []
    for image in value if isinstance(value, list) else []:
        if isinstance(image, dict) and isinstance(image.get("url"), str) and image["url"].startswith("https://"):
            clean: Dict[str, Any] = {"url": image["url"][:2000]}
            for size in ("width", "height"):
                if isinstance(image.get(size), int):
                    clean[size] = image[size]
            images.append(clean)
    images.sort(key=lambda image: image.get("width", 0), reverse=True)
    return images[:4]


def releases_from_artist(artist_name: Any, page: Any) -> List[Dict[str, Any]]:
    """The albums and singles on one artist page (ytmusicapi get_artist), each as a release record."""
    found: List[Dict[str, Any]] = []
    artist = _text(artist_name, 120)
    if not isinstance(page, dict):
        return found
    for section in SECTIONS:
        block = page.get(section)
        results = block.get("results") if isinstance(block, dict) else None
        for entry in results if isinstance(results, list) else []:
            if not isinstance(entry, dict):
                continue
            browse_id = _text(entry.get("browseId"), 120)
            title = _text(entry.get("title"))
            key = f"album:{browse_id}"
            if not title or not is_release_key(key):
                continue
            found.append({
                "key": key,
                "browseId": browse_id,
                "title": title,
                "artist": artist,
                "year": _year(entry.get("year")),
                "images": _thumbnails(entry.get("thumbnails")),
            })
    return found


def followed_artists(subscriptions: Any, limit: int = MAX_ARTISTS) -> List[Tuple[str, str]]:
    """(channel id, name) of the followed artists (ytmusicapi get_library_subscriptions), at most *limit*."""
    artists: List[Tuple[str, str]] = []
    seen = set()
    for entry in subscriptions if isinstance(subscriptions, list) else []:
        if not isinstance(entry, dict):
            continue
        channel = _text(entry.get("browseId") or entry.get("channelId"), 64)
        name = _text(entry.get("artist") or entry.get("title") or entry.get("name"), 120)
        if channel.startswith("UC") and name and channel not in seen:
            seen.add(channel)
            artists.append((channel, name))
    # The massive artists are always checked, whatever their place in the list.
    artists.sort(key=lambda pair: massive_rank(pair[1]) < 0)
    return artists[:limit]


def empty_state() -> Dict[str, Any]:
    return {"v": STATE_VERSION, "baseline": False, "seen": {}, "dismissed": []}


def clean_state(value: Any) -> Dict[str, Any]:
    """A stored state, checked: anything malformed starts again from an empty state."""
    if not isinstance(value, dict) or value.get("v") != STATE_VERSION or not isinstance(value.get("seen"), dict):
        return empty_state()
    seen: Dict[str, Dict[str, Any]] = {}
    for key, record in value["seen"].items():
        if is_release_key(key) and isinstance(record, dict):
            first = record.get("first") if isinstance(record.get("first"), str) else ""
            seen[key] = {**{k: record[k] for k in ("title", "artist", "browseId", "images") if k in record}, "first": first}
    dismissed = [key for key in value.get("dismissed", []) if is_release_key(key)] if isinstance(value.get("dismissed"), list) else []
    return {"v": STATE_VERSION, "baseline": value.get("baseline") is True, "seen": seen, "dismissed": dismissed[-MAX_SEEN:]}


def _days_between(first: str, today: datetime.date) -> Optional[int]:
    try:
        return (today - datetime.date.fromisoformat(first)).days
    except (TypeError, ValueError):
        return None


def track_releases(state: Any, found: Iterable[Dict[str, Any]], today: datetime.date) -> Tuple[Dict[str, Any], List[str]]:
    """Fold one check's releases into *state*. Answers the new state and the keys first seen today (the toasts)."""
    current = clean_state(state)
    baseline = current["baseline"]
    seen = current["seen"]
    fresh: List[str] = []
    for release in found:
        key = release.get("key")
        if not is_release_key(key) or key in seen:
            continue
        recent = release.get("year", 0) in (0, today.year, today.year - 1)
        first = today.isoformat() if baseline and recent else ""
        seen[key] = {
            "first": first,
            "title": _text(release.get("title")),
            "artist": _text(release.get("artist"), 120),
            "browseId": _text(release.get("browseId"), 120),
            "images": release.get("images") if isinstance(release.get("images"), list) else [],
        }
        if first:
            fresh.append(key)
    if len(seen) > MAX_SEEN:
        # Forget the oldest learned-only records first; Out now records stay.
        learned = [key for key, record in seen.items() if not record["first"]]
        for key in learned[: len(seen) - MAX_SEEN]:
            seen.pop(key, None)
    current["baseline"] = True
    return current, fresh


def out_now(state: Any, today: datetime.date) -> List[Dict[str, Any]]:
    """The speed dial tiles for the releases that are Out now: massive artists first (Uzi, then Drake), then newest."""
    current = clean_state(state)
    dismissed = set(current["dismissed"])
    tiles: List[Tuple[Tuple[int, int, str], Dict[str, Any]]] = []
    for key, record in current["seen"].items():
        first = record.get("first", "")
        age = _days_between(first, today) if first else None
        if age is None or age < 0 or key in dismissed:
            continue
        rank = massive_rank(record.get("artist"))
        if rank < 0 and age >= OUT_NOW_DAYS:
            continue
        images = record.get("images") if isinstance(record.get("images"), list) else []
        tile = {
            "type": "album",
            "id": record.get("browseId") or key.split(":", 1)[1],
            "title": record.get("title") or "",
            "subtitle": record.get("artist") or "",
            "thumbnail": images[0]["url"] if images and isinstance(images[0], dict) else "",
            "images": images,
            "round": False,
            "pinned": False,
            "browseId": record.get("browseId") or key.split(":", 1)[1],
            "videoId": "",
            "playlistId": "",
            "params": "",
            "outNow": True,
            "releaseKey": key,
            "releasedOn": first,
            "massive": rank >= 0,
        }
        if tile["title"]:
            tiles.append(((rank if rank >= 0 else len(MASSIVE_ARTISTS), age, tile["title"].lower()), tile))
    tiles.sort(key=lambda pair: pair[0])
    return [tile for _, tile in tiles]


def dismiss(state: Any, key: Any) -> Dict[str, Any]:
    """Takes a release off the speed dial's Out now place (the user's "Remove from Out now")."""
    current = clean_state(state)
    if is_release_key(key) and key in current["seen"] and key not in current["dismissed"]:
        current["dismissed"].append(key)
    return current
