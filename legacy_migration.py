"""One-time copy of the plugin's own folders from its earlier installs.

Decky keys a plugin's settings, data and logs by its install folder:
DECKY_HOME/settings/<folder>, DECKY_HOME/data/<folder> and DECKY_HOME/logs/<folder>.
Awesome Mix installs as "eternal-mix" since 1.2.0 (Core installs and updates
it there). Earlier it lived in "Awesome Mix", and before that, as Now Playing
Plus, in "Now Playing Plus". On first start this module copies the old folders
into the new ones:

- it only copies: nothing in the old folders is moved, changed or deleted;
- a file that already exists in the new folder is never overwritten;
- settings and data are copied only into a new folder that is still empty
  (a folder the plugin already wrote to is newer and is left alone); logs are
  merged file by file, because Decky writes its own log there before the
  plugin starts and old and new log names never collide;
- files are copied as opaque bytes: nothing is read, parsed or logged (the
  settings hold the YouTube Music sign-in and the user's fanart.tv key);
- each file is copied to a temporary name and renamed into place, so an
  interrupted copy never leaves a truncated file under the real name;
- a marker file in the new settings folder (.eternal-mix-migration.json)
  records the result. "done" or "none" means it never runs again; "partial"
  (an error happened) means the next start retries only the kinds that did
  not finish.

From "Awesome Mix" everything is copied except what the plugin rebuilds or
only needs while running: the YouTube Music sign-in browser profile (a full
browser profile with cookies, only used while signing in), the YouTube Music
response cache, the old migration marker and data/plugin-update (downloads of
the old self-update channel).

From "Now Playing Plus" (only when there is no "Awesome Mix" folder) only an
explicit allow-list of settings entries is copied, as Awesome Mix 1.0 did:
not the Spotify settings, tokens and caches (Spotify was removed), the sign-in
browser profile, the response cache, temporary files, or any file this plugin
does not know about. Its data and logs are not copied.

Standard library only: this module must import on Decky's frozen Windows Python.
"""
from __future__ import annotations

import json
import os
import shutil
import time
from typing import Callable, Dict, List, Optional, Sequence

PLUGIN_ID = "eternal-mix"
AWESOME_MIX_FOLDER = "Awesome Mix"
NOW_PLAYING_PLUS_FOLDER = "Now Playing Plus"
# Searched in this order; the first one found is the source of every kind.
LEGACY_FOLDER_NAMES = (AWESOME_MIX_FOLDER, NOW_PLAYING_PLUS_FOLDER)
MARKER_NAME = ".eternal-mix-migration.json"
# Awesome Mix 1.0-1.1's marker of its own copy from Now Playing Plus.
PREVIOUS_MARKER_NAME = ".awesome-mix-migration.json"
TEMP_SUFFIX = ".eternal-migrating"
KINDS = ("settings", "data", "logs")
# Top-level entries never copied, per kind.
SKIPPED_ENTRIES = {
    "settings": ("youtube-music-browser-profile", "youtube-music-response-cache", PREVIOUS_MARKER_NAME),
    "data": ("plugin-update",),
}
# Folders never copied at any depth, per kind.
SKIPPED_DIR_NAMES: Dict[str, Sequence[str]] = {}
# Kinds merged file by file even when the new folder already holds files.
MERGED_KINDS = ("logs",)
# Kinds copied from Now Playing Plus (settings only, through the allow-list).
NOW_PLAYING_PLUS_KINDS = ("settings",)

# Plain files copied as opaque bytes. youtube-music.json holds the YouTube
# Music sign-in (request headers) and artist-background-providers.json holds
# the user's own fanart.tv API key: both are copied so the login and the key
# carry over, and are never opened by the migration.
COPIED_FILES = (
    "source-behavior.json",
    "local-music.json",
    "local-music-library.json",
    "youtube-music.json",
    "youtube-music-library-cache.json",
    "youtube-music-unavailable.json",
    "artist-background-selections.json",
    "artist-background-providers.json",
)

# Folders of images the plugin downloaded or the user picked.
COPIED_DIRECTORIES = (
    "local-music-covers",
    "local-music-artist-profiles",
    "local-music-artist-backgrounds",
    "youtube-music-artist-backgrounds",
)


def _same_dir(first: str, second: str) -> bool:
    if os.path.normcase(os.path.abspath(first)) == os.path.normcase(os.path.abspath(second)):
        return True
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False


def _find_source(target: str, legacy_names: Sequence[str]) -> str:
    parent = os.path.dirname(os.path.abspath(target))
    for name in legacy_names:
        candidate = os.path.join(parent, name)
        if os.path.isdir(candidate) and not os.path.islink(candidate) and not _same_dir(candidate, target):
            return candidate
    return ""


def _is_empty(target: str) -> bool:
    if not os.path.isdir(target):
        return True
    for name in os.listdir(target):
        if name == MARKER_NAME or name.endswith(TEMP_SUFFIX):
            continue
        return False
    return True


def _remove_leftover_temp_files(target: str) -> None:
    """Remove this module's own temporary files from an interrupted run."""
    if not os.path.isdir(target):
        return
    for directory, subdirectories, files in os.walk(target, followlinks=False):
        subdirectories[:] = [name for name in subdirectories if not os.path.islink(os.path.join(directory, name))]
        for name in files:
            if name.endswith(TEMP_SUFFIX):
                path = os.path.join(directory, name)
                if os.path.isfile(path) and not os.path.islink(path):
                    os.remove(path)


def _copy_file_missing(origin: str, destination: str) -> bool:
    if os.path.lexists(destination):
        return False
    temporary = destination + TEMP_SUFFIX
    if os.path.lexists(temporary):
        os.remove(temporary)
    shutil.copy2(origin, temporary)
    if os.path.lexists(destination):
        # Written by someone else meanwhile: theirs is newer.
        os.remove(temporary)
        return False
    os.replace(temporary, destination)
    return True


def _copy_tree_missing(source: str, target: str, skipped: Sequence[str], skipped_dirs: Sequence[str] = ()) -> List[str]:
    """Copy regular files under source that do not exist under target.

    Returns the relative paths copied. Symbolic links are never followed.
    """
    copied: List[str] = []
    os.makedirs(target, exist_ok=True)
    for directory, subdirectories, files in os.walk(source, followlinks=False):
        relative = os.path.relpath(directory, source)
        if relative == ".":
            subdirectories[:] = [name for name in subdirectories if name not in skipped]
            files = [name for name in files if name not in skipped and name != MARKER_NAME]
        subdirectories[:] = sorted(
            name for name in subdirectories
            if name not in skipped_dirs and not os.path.islink(os.path.join(directory, name)))
        destination_dir = target if relative == "." else os.path.join(target, relative)
        if os.path.lexists(destination_dir) and not os.path.isdir(destination_dir):
            continue
        os.makedirs(destination_dir, exist_ok=True)
        for name in sorted(files):
            if name.endswith(TEMP_SUFFIX):
                continue
            origin = os.path.join(directory, name)
            if os.path.islink(origin) or not os.path.isfile(origin):
                continue
            if _copy_file_missing(origin, os.path.join(destination_dir, name)):
                copied.append(name if relative == "." else os.path.join(relative, name).replace(os.sep, "/"))
    return copied


def _read_marker(path: str) -> Optional[dict]:
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def _write_marker(path: str, data: dict) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temporary = path + TEMP_SUFFIX
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, sort_keys=True)
    os.replace(temporary, path)


def _summarise(copied: List[str]) -> str:
    tops: Dict[str, int] = {}
    for name in copied:
        top = name.split("/", 1)[0] + "/" if "/" in name else name
        tops[top] = tops.get(top, 0) + 1
    return ", ".join(f"{top} ({count} files)" if top.endswith("/") else top for top, count in sorted(tops.items()))


def _copy_now_playing_plus_settings(source: str, target: str) -> List[str]:
    """Copy the allow-listed Now Playing Plus settings entries that target lacks."""
    copied: List[str] = []
    os.makedirs(target, exist_ok=True)
    for name in COPIED_FILES:
        origin = os.path.join(source, name)
        if os.path.isfile(origin) and not os.path.islink(origin):
            if _copy_file_missing(origin, os.path.join(target, name)):
                copied.append(name)
    for name in COPIED_DIRECTORIES:
        origin = os.path.join(source, name)
        if os.path.isdir(origin) and not os.path.islink(origin):
            copied.extend(f"{name}/{rel}" for rel in _copy_tree_missing(origin, os.path.join(target, name), ()))
    return copied


def _copy_kind(kind: str, source: str, target: str) -> List[str]:
    if os.path.basename(source) == NOW_PLAYING_PLUS_FOLDER:
        return _copy_now_playing_plus_settings(source, target)
    return _copy_tree_missing(source, target, SKIPPED_ENTRIES.get(kind, ()), SKIPPED_DIR_NAMES.get(kind, ()))


def _find_sources(targets: Dict[str, str], legacy_names: Sequence[str]) -> Dict[str, str]:
    """The old folder of each kind: all from the first legacy name that has any folder."""
    for name in legacy_names:
        found = {kind: _find_source(path, (name,)) if path else "" for kind, path in targets.items()}
        if name == NOW_PLAYING_PLUS_FOLDER:
            found = {kind: (path if kind in NOW_PLAYING_PLUS_KINDS else "") for kind, path in found.items()}
        if any(found.values()):
            return found
    return {kind: "" for kind in targets}


def migrate_legacy_folders(
    settings_dir: str,
    data_dir: str,
    log_dir: str,
    log: Optional[Callable[[str], None]] = None,
    legacy_names: Sequence[str] = LEGACY_FOLDER_NAMES,
    copy_kind: Callable[[str, str, str], List[str]] = _copy_kind,
) -> Dict[str, object]:
    """Copy the old settings, data and logs into eternal-mix's folders, once.

    Returns a summary with "status": "done" (finished now), "already" (marker
    says it finished before), "none" (no old folder), "partial" (a kind failed
    and will be retried on the next start) or "error" (nothing could be
    recorded). Never raises.
    """
    def note(message: str) -> None:
        if log is not None:
            try:
                log(message)
            except Exception:
                pass

    summary: Dict[str, object] = {"status": "none", "sources": {}, "copied": {}, "skipped": {}, "errors": {}}
    try:
        if not settings_dir:
            summary["status"] = "error"
            return summary
        targets = {"settings": settings_dir, "data": data_dir, "logs": log_dir}
        marker_path = os.path.join(os.path.abspath(settings_dir), MARKER_NAME)
        previous = _read_marker(marker_path)
        if previous and previous.get("status") in ("done", "none"):
            summary["status"] = "already"
            return summary
        previous_completed = list(previous.get("completed", [])) if previous else []
        previous_started = list(previous.get("started", [])) if previous else []

        sources = _find_sources(targets, legacy_names)
        summary["sources"] = {kind: os.path.basename(path) for kind, path in sources.items() if path}
        if not any(sources.values()):
            _write_marker(marker_path, {"version": 1, "plugin": PLUGIN_ID, "status": "none", "at": int(time.time())})
            return summary

        state = {
            "version": 1,
            "plugin": PLUGIN_ID,
            "status": "partial",
            "sources": summary["sources"],
            "started": previous_started,
            "completed": previous_completed,
            "copied": dict(previous.get("copied", {})) if previous else {},
            "skipped": {},
            "errors": {},
            "at": int(time.time()),
        }
        copied_now: Dict[str, int] = {}
        for kind in KINDS:
            source, target = sources[kind], targets[kind]
            if kind in previous_completed:
                continue
            if not source or not target:
                state["completed"].append(kind)
                continue
            resumed = kind in previous_started
            if kind not in MERGED_KINDS and not resumed and not _is_empty(target):
                # The plugin already wrote here: its data is newer than the old folder's.
                state["skipped"][kind] = "new folder not empty"
                state["completed"].append(kind)
                note(f"Migration: {kind} not copied from '{os.path.basename(source)}': the new folder already has data")
                continue
            if kind not in state["started"]:
                state["started"].append(kind)
            _write_marker(marker_path, state)
            try:
                _remove_leftover_temp_files(target)
                copied = copy_kind(kind, source, target)
            except Exception as exc:
                state["errors"][kind] = type(exc).__name__
                note(f"Migration: copying {kind} from '{os.path.basename(source)}' failed ({type(exc).__name__}); will retry on next start")
                continue
            copied_now[kind] = len(copied)
            state["copied"][kind] = int(state["copied"].get(kind, 0)) + len(copied)
            state["completed"].append(kind)
            note(f"Migration: copied {kind} from '{os.path.basename(source)}': {_summarise(copied) or 'nothing new'}")

        state["status"] = "partial" if state["errors"] else "done"
        state["at"] = int(time.time())
        _write_marker(marker_path, state)
        summary.update(status=state["status"], copied=copied_now, skipped=state["skipped"], errors=state["errors"])
    except Exception as exc:
        summary["status"] = "error"
        note(f"Migration of the old plugin folders failed: {type(exc).__name__}")
    return summary
