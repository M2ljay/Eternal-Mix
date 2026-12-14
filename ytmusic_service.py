from __future__ import annotations

import contextlib
import datetime
import functools
import hashlib
import json
import os
import tempfile
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Dict, List, Optional, Tuple

import mix_releases
import mix_soundtrack
import mix_speed_dial


class _NothingToCache(Exception):
    def __init__(self, value: Dict[str, Any]) -> None:
        super().__init__("nothing to cache")
        self.value = value


_YTDLP_LEVEL_TOKEN = re.compile(r"\b(?:ERROR|CRITICAL|FATAL|WARNING)\s*:\s*")
_ANSI_ESCAPE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def plain_ytdlp_message(value: Any) -> str:
    """yt-dlp's text without its level words ("ERROR: [youtube] ..." -> "[youtube] ...").

    A client that cannot give a stream is an expected step before the next client, not a
    plugin error. Core's Health counts every log line with "ERROR:" in it, so a song that
    played after one fallback used to be reported as an error from Awesome Mix.
    """
    text = _ANSI_ESCAPE.sub("", str(value or ""))
    return re.sub(r"\s+", " ", _YTDLP_LEVEL_TOKEN.sub("", text)).strip()[:400]


class YtDlpLogger:
    """yt-dlp's logger: nothing reaches stderr (which Decky writes to the plugin's log).

    Debug and info lines are dropped; warnings go to the plugin's own log as plain notes;
    errors are dropped here because the exception yt-dlp raises right after carries the
    same text, and the caller logs that once.
    """

    def __init__(self, log: Callable[[str], None]) -> None:
        self._log = log

    def debug(self, message: str) -> None:
        return None

    def info(self, message: str) -> None:
        return None

    def warning(self, message: str) -> None:
        try:
            self._log(f"yt-dlp note: {plain_ytdlp_message(message)}")
        except Exception:
            pass

    def error(self, message: str) -> None:
        return None


class YouTubeMusicService:
    """Small ytmusicapi adapter with Now Playing-shaped responses."""

    def __init__(
        self,
        settings_dir: str,
        vendor_dir: str,
        logger,
        browser_launcher: Optional[Callable[[str, List[str], str], Dict[str, Any]]] = None,
        process_terminator: Optional[Callable[[int], bool]] = None,
    ) -> None:
        self.settings_dir = settings_dir
        self.vendor_dir = vendor_dir
        self.settings_path = os.path.join(settings_dir, "youtube-music.json")
        self.library_cache_path = os.path.join(settings_dir, "youtube-music-library-cache.json")
        self.response_cache_dir = os.path.join(settings_dir, "youtube-music-response-cache")
        self.browser_profile_dir = os.path.join(settings_dir, "youtube-music-browser-profile")
        self.unavailable_path = os.path.join(settings_dir, "youtube-music-unavailable.json")
        # The last good speed dial (from the Speed dial shelf or the listening history), and
        # the user's pins: kept outside the response cache, so clearing the cache never drops
        # them. v3: the v1 and v2 files were taken from the web home feed, which has no Speed
        # dial shelf, so they may hold some other shelf; they are removed on first use and
        # never read.
        self.speed_dial_last_good_path = os.path.join(settings_dir, "youtube-music-speed-dial-last-good-v3.json")
        self._speed_dial_last_good_old_paths = tuple(
            os.path.join(settings_dir, name)
            for name in ("youtube-music-speed-dial-last-good.json", "youtube-music-speed-dial-last-good-v2.json"))
        self._speed_dial_account_tried = False
        self.speed_dial_pins_path = os.path.join(settings_dir, "youtube-music-speed-dial-pins.json")
        self.releases_path = os.path.join(settings_dir, "youtube-music-releases.json")
        self._releases_lock = threading.Lock()
        self._logger = logger
        self._lock = threading.RLock()
        self._client: Any = None
        self._client_signature = ""
        self._cache: Dict[str, Tuple[float, Any]] = {}
        self._cache_generation = 0
        self._library_cache_memory: Optional[Dict[str, Any]] = None
        self._stream_cache: Dict[str, Dict[str, Any]] = {}
        self._stream_inflight: Dict[str, threading.Event] = {}
        # Tracks YouTube refused to play (private, removed, age-gated, ...),
        # remembered so they fail instantly instead of being looked up again
        # by the player, the local relay and the prefetcher.
        self._unavailable: Dict[str, Dict[str, Any]] = self._load_unavailable()
        # Like (Core 3.4.23 review): the account's rating per song as last read or set here (videoId -> (when, liked)), memory only.
        self._like_state: Dict[str, Tuple[float, bool]] = {}
        # Pictures fetched for the frontend when the page could not load them itself (URL -> data URL), memory only.
        self._image_cache: Dict[str, str] = {}
        # Core 3.4.25 (AI): the video ids of the account's own uploads seen in any answer (videoId -> when), memory only.
        # An upload plays through the signed-in path first and is liked through the "Liked Uploads" playlist.
        self._upload_ids: Dict[str, float] = {}
        self._upload_ids_scanned = False
        # Core 3.4.26 (AN4): lyrics per song (videoId -> (when, answer)), memory first, then the
        # response cache on disk. A song without lyrics is kept for a day, lyrics for 30 days; failures are not kept.
        self._lyrics_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}
        # The "Liked Uploads" playlist's members as last read or changed here: (when, {videoId: setVideoId}).
        self._liked_uploads_members_cache: Optional[Tuple[float, Dict[str, str]]] = None
        self._liked_uploads_lock = threading.RLock()
        self._browser_launcher = browser_launcher
        self._process_terminator = process_terminator
        self._browser_auth_lock = threading.RLock()
        self._browser_auth_cancel = threading.Event()
        self._browser_auth_thread: Optional[threading.Thread] = None
        self._browser_auth_pid = 0
        self._browser_auth_state: Dict[str, Any] = {
            "running": False,
            "phase": "idle",
            "error": "",
        }
        self.settings = self._load_settings()

    def _log(self, message: str) -> None:
        try:
            self._logger(message)
        except Exception:
            pass

    @staticmethod
    def _defaults() -> Dict[str, Any]:
        return {
            "auth": {},
            "profile": {},
            "audio_quality": "high",
            "compact_saved_tracks": False,
        }

    def _load_settings(self) -> Dict[str, Any]:
        result = self._defaults()
        try:
            if os.path.isfile(self.settings_path):
                with open(self.settings_path, "r", encoding="utf-8") as handle:
                    value = json.load(handle)
                if isinstance(value, dict):
                    result.update(value)
        except Exception as exc:
            self._log(f"YouTube Music settings load error: {exc}")
        if not isinstance(result.get("auth"), dict):
            result["auth"] = {}
        if not isinstance(result.get("profile"), dict):
            result["profile"] = {}
        quality = str(result.get("audio_quality") or "high").lower()
        result["audio_quality"] = quality if quality in {"low", "medium", "high"} else "high"
        result["compact_saved_tracks"] = bool(result.get("compact_saved_tracks", False))
        return result

    def _save_settings(self) -> None:
        os.makedirs(self.settings_dir, exist_ok=True)
        temporary = self.settings_path + ".tmp"
        with open(temporary, "w", encoding="utf-8") as handle:
            json.dump(self.settings, handle, ensure_ascii=False, indent=2)
        os.replace(temporary, self.settings_path)
        try:
            os.chmod(self.settings_path, 0o600)
        except Exception:
            pass

    def public_settings(self) -> Dict[str, Any]:
        profile = self.settings.get("profile") if isinstance(self.settings.get("profile"), dict) else {}
        return {
            "authenticated": bool(self.settings.get("auth")),
            "displayName": str(profile.get("accountName") or ""),
            "userId": str(profile.get("channelHandle") or ""),
            "avatar": str(profile.get("accountPhotoUrl") or ""),
            "audioQuality": str(self.settings.get("audio_quality") or "high"),
            "compactSavedTracks": bool(self.settings.get("compact_saved_tracks", False)),
        }

    @staticmethod
    def _normalize_browser_headers(headers_raw: str) -> str:
        lines = str(headers_raw or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
        normalized: List[str] = []
        skip_pseudo_value = False
        for line in lines:
            if skip_pseudo_value:
                skip_pseudo_value = False
                continue
            stripped = line.strip()
            if re.fullmatch(r":[a-z0-9-]+", stripped, flags=re.IGNORECASE):
                skip_pseudo_value = True
                continue
            normalized.append(line)
        return "\n".join(normalized).strip()

    @staticmethod
    def _browser_executable() -> str:
        candidates = [
            os.path.join(os.environ.get("PROGRAMFILES", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(os.environ.get("PROGRAMFILES", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
        ]
        return next((path for path in candidates if path and os.path.isfile(path)), "")

    def _set_browser_auth_state(self, **changes: Any) -> None:
        with self._browser_auth_lock:
            self._browser_auth_state.update(changes)

    def browser_auth_status(self) -> Dict[str, Any]:
        with self._browser_auth_lock:
            state = dict(self._browser_auth_state)
        state["settings"] = self.public_settings()
        return state

    def start_browser_auth(self) -> Dict[str, Any]:
        with self._browser_auth_lock:
            if self._browser_auth_thread is not None and self._browser_auth_thread.is_alive():
                return self.browser_auth_status()
            browser = self._browser_executable()
            if not browser:
                raise RuntimeError("A supported browser was not found")
            self._browser_auth_cancel.clear()
            self._browser_auth_state = {"running": True, "phase": "opening", "error": ""}
            thread = threading.Thread(
                target=self._browser_auth_worker,
                args=(browser,),
                name="NowPlaying-YouTubeMusicAuth",
                daemon=True,
            )
            self._browser_auth_thread = thread
            thread.start()
        return self.browser_auth_status()

    def cancel_browser_auth(self) -> Dict[str, Any]:
        self._browser_auth_cancel.set()
        self._set_browser_auth_state(running=False, phase="cancelled")
        return self.browser_auth_status()

    def _browser_auth_worker(self, browser: str) -> None:
        profile_dir = self.browser_profile_dir
        profile_preexisting = os.path.isdir(profile_dir)
        os.makedirs(profile_dir, exist_ok=True)
        browser_process: Optional[subprocess.Popen] = None
        websocket_connection: Any = None
        launched_pid = 0
        authenticated = False
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
                probe.bind(("127.0.0.1", 0))
                port = int(probe.getsockname()[1])
            arguments = [
                f"--remote-debugging-port={port}",
                "--remote-debugging-address=127.0.0.1",
                "--remote-allow-origins=*",
                f"--user-data-dir={profile_dir}",
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-background-mode",
                "--new-window",
                "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F",
            ]
            if self._browser_launcher is not None:
                launched = self._browser_launcher(browser, arguments, os.path.dirname(browser))
                if not launched.get("ok"):
                    raise RuntimeError(str(launched.get("error") or "Unable to open the browser"))
                launched_pid = int(launched.get("pid") or 0)
            else:
                browser_process = subprocess.Popen(
                    [browser, *arguments],
                    cwd=os.path.dirname(browser),
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                launched_pid = int(browser_process.pid or 0)
            self._browser_auth_pid = launched_pid
            self._set_browser_auth_state(phase="waitingForLogin")
            self._ensure_imports()
            import websocket
            from ytmusicapi.helpers import get_authorization

            command_id = 0
            current_target_id = ""
            current_target_url = ""
            pending_cookie_commands: set[int] = set()
            last_target_check = 0.0
            last_cookie_check = 0.0
            last_connect_attempt = 0.0
            last_targets_seen = 0.0
            last_connection_error = ""

            def load_targets() -> List[Dict[str, Any]]:
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=0.6) as response:
                        loaded = json.loads(response.read().decode("utf-8", errors="replace"))
                    return [item for item in loaded if isinstance(item, dict) and item.get("type") == "page"] if isinstance(loaded, list) else []
                except Exception:
                    return []

            def preferred_target(targets: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
                usable = [item for item in targets if item.get("webSocketDebuggerUrl")]
                if not usable:
                    return None
                return next((item for item in usable if "music.youtube.com" in str(item.get("url") or "")), None) or next(
                    (item for item in usable if "google.com" in str(item.get("url") or "")), None
                ) or usable[0]

            def close_connection() -> None:
                nonlocal websocket_connection, current_target_id, current_target_url
                if websocket_connection is not None:
                    try:
                        websocket_connection.close()
                    except Exception:
                        pass
                websocket_connection = None
                current_target_id = ""
                current_target_url = ""
                pending_cookie_commands.clear()

            def send(method: str, params: Optional[Dict[str, Any]] = None) -> int:
                nonlocal command_id
                command_id += 1
                websocket_connection.send(json.dumps({"id": command_id, "method": method, "params": params or {}}))
                return command_id

            auth_deadline = time.monotonic() + 180.0
            while time.monotonic() < auth_deadline and not self._browser_auth_cancel.is_set():
                if browser_process is not None and browser_process.poll() is not None:
                    raise RuntimeError("The YouTube Music sign-in window was closed")

                now = time.monotonic()
                if now - last_target_check >= 0.5:
                    targets = load_targets()
                    last_target_check = now
                    if targets:
                        last_targets_seen = now
                    target = preferred_target(targets)
                    target_id = str(target.get("id") or "") if target else ""
                    target_url = str(target.get("url") or "") if target else ""
                    should_switch = bool(
                        target
                        and target_id != current_target_id
                        and (websocket_connection is None or "music.youtube.com" in target_url or not current_target_id)
                    )
                    if should_switch:
                        close_connection()
                        try:
                            websocket_connection = websocket.create_connection(
                                str(target["webSocketDebuggerUrl"]),
                                timeout=0.45,
                                origin=f"http://127.0.0.1:{port}",
                            )
                            current_target_id = target_id
                            current_target_url = target_url
                            send("Network.enable", {"maxTotalBufferSize": 0, "maxResourceBufferSize": 0})
                            send("Page.enable")
                            last_connection_error = ""
                        except Exception as exc:
                            last_connection_error = f"{type(exc).__name__}: {exc}"
                            close_connection()

                if websocket_connection is None:
                    if last_targets_seen and now - last_targets_seen > 3.0:
                        raise RuntimeError("The YouTube Music sign-in window was closed")
                    time.sleep(0.12)
                    continue

                if now - last_cookie_check >= 0.75:
                    try:
                        cookie_command = send(
                            "Network.getCookies",
                            {"urls": ["https://music.youtube.com/", "https://www.youtube.com/"]},
                        )
                        pending_cookie_commands.add(cookie_command)
                        last_cookie_check = now
                    except Exception as exc:
                        last_connection_error = f"{type(exc).__name__}: {exc}"
                        close_connection()
                        continue

                try:
                    message = json.loads(websocket_connection.recv())
                except websocket.WebSocketTimeoutException:
                    continue
                except (websocket.WebSocketConnectionClosedException, ConnectionError, OSError) as exc:
                    last_connection_error = f"{type(exc).__name__}: {exc}"
                    close_connection()
                    continue

                response_id = int(message.get("id") or 0)
                if response_id not in pending_cookie_commands:
                    continue
                pending_cookie_commands.discard(response_id)
                result = message.get("result") if isinstance(message.get("result"), dict) else {}
                cookies = result.get("cookies") if isinstance(result.get("cookies"), list) else []
                cookie_values: Dict[str, str] = {}
                for cookie in cookies:
                    if not isinstance(cookie, dict):
                        continue
                    name = str(cookie.get("name") or "")
                    value = str(cookie.get("value") or "")
                    domain = str(cookie.get("domain") or "").lstrip(".").lower()
                    if name and value and (domain.endswith("youtube.com") or domain.endswith("google.com")):
                        cookie_values[name] = value
                sapisid = cookie_values.get("__Secure-3PAPISID", "")
                if not sapisid or time.monotonic() - last_connect_attempt < 1.5:
                    continue
                last_connect_attempt = time.monotonic()
                cookie_header = "; ".join(f"{name}={value}" for name, value in sorted(cookie_values.items()))
                origin = "https://music.youtube.com"
                authorization = get_authorization(f"{sapisid} {origin}")
                headers = {
                    "authorization": authorization,
                    "cookie": cookie_header,
                    "origin": origin,
                    "x-goog-authuser": "0",
                    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                }
                try:
                    self.connect("\n".join(f"{key}: {value}" for key, value in headers.items()))
                    authenticated = True
                    break
                except Exception as exc:
                    last_connection_error = f"{type(exc).__name__}: {exc}"

            if self._browser_auth_cancel.is_set():
                self._set_browser_auth_state(running=False, phase="cancelled")
                return
            if not authenticated:
                suffix = f" ({last_connection_error})" if last_connection_error else ""
                raise RuntimeError(f"YouTube Music sign-in timed out{suffix}")
            self._set_browser_auth_state(running=False, phase="connected", error="")
        except Exception as exc:
            if not self._browser_auth_cancel.is_set():
                self._log(f"YouTube Music automatic authentication error: {type(exc).__name__}: {exc}")
                self._set_browser_auth_state(running=False, phase="error", error=str(exc))
        finally:
            if websocket_connection is not None:
                try:
                    websocket_connection.send(json.dumps({"id": 999999, "method": "Browser.close"}))
                except Exception:
                    pass
                try:
                    websocket_connection.close()
                except Exception:
                    pass
            if browser_process is not None:
                try:
                    browser_process.wait(timeout=3.0)
                except Exception:
                    try:
                        browser_process.terminate()
                    except Exception:
                        pass
            elif launched_pid and self._process_terminator is not None:
                time.sleep(0.4)
                self._process_terminator(launched_pid)
            self._browser_auth_pid = 0
            if not authenticated and not profile_preexisting:
                for _ in range(8):
                    try:
                        shutil.rmtree(profile_dir)
                        break
                    except Exception:
                        time.sleep(0.25)


    def _ensure_imports(self) -> None:
        if self.vendor_dir and self.vendor_dir not in sys.path:
            sys.path.insert(0, self.vendor_dir)
        # Minimal embedded runtimes (Decky) ship a partial standard library.
        # yt-dlp and ytmusicapi need a few pure-Python packages that may be
        # missing submodules; activate the vendored copies for each.
        self._ensure_stdlib_package("xml", "xml.etree.ElementTree")
        self._ensure_stdlib_package("html", "html.parser")

    def _ensure_stdlib_package(self, package_name: str, probe_module: str) -> None:
        """Make a vendored pure-Python stdlib package importable.

        Some Decky Python runtimes expose a partial package (e.g. ``xml`` or
        ``html``) that exists but misses submodules such as ``xml.etree`` or
        ``html.parser``. Because the partial package is resolved first, simply
        placing a vendored copy on ``sys.path`` never helps. Two strategies are
        tried: first extend the existing package's ``__path__`` (keeps whatever
        stdlib parts exist); if that still fails — for example because the
        partial ``__init__`` also misses attributes such as ``html.unescape`` —
        fully replace the package with the complete vendored copy.
        """
        try:
            __import__(probe_module)
            return
        except Exception:
            pass
        vendor_pkg = os.path.join(self.vendor_dir, package_name) if self.vendor_dir else ""
        if not vendor_pkg or not os.path.isdir(vendor_pkg):
            return
        import importlib

        # Attempt 1: extend the partial package's search path.
        try:
            package = sys.modules.get(package_name) or importlib.import_module(package_name)
            package_paths = getattr(package, "__path__", None)
            if package_paths is not None and vendor_pkg not in list(package_paths):
                try:
                    package_paths.append(vendor_pkg)
                except Exception:
                    package.__path__ = [*list(package_paths), vendor_pkg]  # type: ignore[attr-defined]
            importlib.invalidate_caches()
            __import__(probe_module)
            self._log(f"YouTube Music: vendored {probe_module} activated (path extension)")
            return
        except Exception:
            pass

        # Attempt 2: fully replace the partial package with the vendored copy.
        try:
            if self.vendor_dir in sys.path:
                sys.path.remove(self.vendor_dir)
            sys.path.insert(0, self.vendor_dir)
            for module_name in [name for name in list(sys.modules) if name == package_name or name.startswith(f"{package_name}.")]:
                sys.modules.pop(module_name, None)
            importlib.invalidate_caches()
            __import__(probe_module)
            self._log(f"YouTube Music: vendored {probe_module} activated (full replacement)")
        except Exception as exc:
            self._log(f"YouTube Music: unable to activate vendored {probe_module}: {type(exc).__name__}: {exc}")

    def warm_up(self) -> float:
        """Load yt-dlp and ytmusicapi and build the client ahead of the first
        song. On a cold start these imports alone take several seconds, which
        is what made the first track after a boot slow."""
        started = time.monotonic()
        self._ensure_imports()
        import yt_dlp
        from yt_dlp.extractor.youtube import YoutubeIE  # noqa: F401  (the heavy extractor module)

        with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "logger": YtDlpLogger(self._log)}):
            pass
        self._client_for_request()
        return time.monotonic() - started

    def _client_for_request(self, authenticated: Optional[bool] = None):
        self._ensure_imports()
        from ytmusicapi import YTMusic

        auth = self.settings.get("auth") if isinstance(self.settings.get("auth"), dict) else {}
        use_auth = bool(auth) if authenticated is None else bool(auth) and authenticated
        signature = json.dumps(auth, sort_keys=True, ensure_ascii=False) if use_auth else "public"
        with self._lock:
            if self._client is None or self._client_signature != signature:
                self._client = YTMusic(auth if use_auth else None, language="en", location="IT")
                self._client_signature = signature
            return self._client

    def _independent_client_for_request(self, authenticated: Optional[bool] = None):
        """Create a request-local client for safe parallel browse/search calls."""
        self._ensure_imports()
        from ytmusicapi import YTMusic

        auth = self.settings.get("auth") if isinstance(self.settings.get("auth"), dict) else {}
        use_auth = bool(auth) if authenticated is None else bool(auth) and authenticated
        return YTMusic(dict(auth) if use_auth else None, language="en", location="IT")


    def _is_oauth(self) -> bool:
        return bool(self.settings.get("oauth"))

    def _has_auth(self) -> bool:
        return bool(self.settings.get("auth")) or bool(self.settings.get("oauth"))

    def _request_context(self, client):
        """Context manager for authenticated browse requests.

        YouTube's WEB_REMIX client only accepts SAPISID-cookie auth and rejects
        OAuth bearer tokens on browse/search/home with a 400 "Request contains
        an invalid argument". The ANDROID_MUSIC client (ytmusicapi's
        ``as_mobile``) accepts the OAuth bearer, so all OAuth-authenticated
        requests run in that context. Public and cookie (browser) auth keep the
        default web client.
        """
        import contextlib

        if self._is_oauth() and hasattr(client, "as_mobile"):
            return client.as_mobile()
        return contextlib.nullcontext()

    def connect(self, headers_raw: str) -> Dict[str, Any]:
        # Chromium uses CRLF, separate name/value lines and HTTP/2 pseudo-header
        # pairs. ytmusicapi accepts the first two but misreads pseudo values.
        value = self._normalize_browser_headers(headers_raw)
        if not value:
            raise RuntimeError("Paste the YouTube Music request headers first")
        self._ensure_imports()
        from ytmusicapi import setup

        auth_text = setup(headers_raw=value)
        auth = json.loads(auth_text) if isinstance(auth_text, str) else auth_text
        if not isinstance(auth, dict) or not auth:
            raise RuntimeError("YouTube Music returned invalid authentication data")
        with self._lock:
            self.settings["auth"] = auth
            self._client = None
            self._client_signature = ""
            profile = self._client_for_request(True).get_account_info()
            self.settings["profile"] = profile if isinstance(profile, dict) else {}
            self.clear_cache()
            self._forget_speed_dial_last_good()
            self._save_settings()
            self._auth_seen = "signed_in"
        self._log_auth_state("signed_in", "signed in again")
        return self.public_settings()

    def disconnect(self) -> Dict[str, Any]:
        self.cancel_browser_auth()
        with self._lock:
            self.settings["auth"] = {}
            self.settings["profile"] = {}
            self.settings.pop("liked_uploads", None)
            self._client = None
            self._client_signature = ""
            self.clear_cache()
            self._forget_speed_dial_last_good()
            self._save_settings()
            self._auth_seen = "unknown"
        try:
            if os.path.isdir(self.browser_profile_dir):
                shutil.rmtree(self.browser_profile_dir)
        except Exception as exc:
            self._log(f"YouTube Music browser profile cleanup error: {exc}")
        return self.public_settings()


    def set_audio_quality(self, quality: str) -> Dict[str, Any]:
        normalized = str(quality or "high").lower()
        if normalized not in {"low", "medium", "high"}:
            normalized = "high"
        with self._lock:
            self.settings["audio_quality"] = normalized
            self._stream_cache.clear()
            self._save_settings()
        return self.public_settings()

    def set_compact_saved_tracks(self, enabled: bool) -> Dict[str, Any]:
        self.settings["compact_saved_tracks"] = bool(enabled)
        self._save_settings()
        return self.public_settings()

    def clear_cache(self) -> Dict[str, int]:
        with self._lock:
            entries = len(self._cache) + len(self._stream_cache)
            self._cache_generation += 1
            self._cache.clear()
            self._stream_cache.clear()
            self._library_cache_memory = None
            self._liked_uploads_members_cache = None
            self._upload_ids_scanned = False
            try:
                if os.path.isfile(self.library_cache_path):
                    os.remove(self.library_cache_path)
                    entries += 1
            except Exception as exc:
                self._log(f"YouTube Music library cache cleanup error: {exc}")
            try:
                if os.path.isdir(self.response_cache_dir):
                    entries += len(os.listdir(self.response_cache_dir))
                    shutil.rmtree(self.response_cache_dir, ignore_errors=True)
            except Exception as exc:
                self._log(f"YouTube Music response cache cleanup error: {exc}")
        return {"entries": entries}

    def _read_library_cache(self) -> Dict[str, Any]:
        with self._lock:
            if isinstance(self._library_cache_memory, dict):
                return self._library_cache_memory
            try:
                if os.path.isfile(self.library_cache_path):
                    with open(self.library_cache_path, "r", encoding="utf-8") as handle:
                        value = json.load(handle)
                    self._library_cache_memory = value if isinstance(value, dict) else {}
                    return self._library_cache_memory
            except Exception as exc:
                self._log(f"YouTube Music library cache read error: {exc}")
            self._library_cache_memory = {}
            return self._library_cache_memory

    def _write_library_cache(
        self,
        section: str,
        payload: Dict[str, Any],
        complete: bool,
        expected_generation: Optional[int] = None,
    ) -> None:
        with self._lock:
            if expected_generation is not None and expected_generation != self._cache_generation:
                return
            try:
                cache = self._read_library_cache()
                cache[str(section)] = {
                    "complete": bool(complete),
                    "updatedAt": time.time(),
                    "payload": payload,
                }
                self._library_cache_memory = cache
                os.makedirs(os.path.dirname(self.library_cache_path), exist_ok=True)
                temporary = self.library_cache_path + f".{os.getpid()}.tmp"
                with open(temporary, "w", encoding="utf-8") as handle:
                    json.dump(cache, handle, ensure_ascii=False, separators=(",", ":"))
                os.replace(temporary, self.library_cache_path)
            except Exception as exc:
                self._log(f"YouTube Music library cache write error: {exc}")

    def _response_cache_path(self, key: str) -> str:
        digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
        return os.path.join(self.response_cache_dir, digest + ".json")

    def _read_response_cache(self, key: str, ttl: float) -> Any:
        try:
            path = self._response_cache_path(key)
            if not os.path.isfile(path):
                return None
            with open(path, "r", encoding="utf-8") as handle:
                value = json.load(handle)
            if not isinstance(value, dict) or value.get("key") != key:
                return None
            if time.time() - float(value.get("storedAt") or 0.0) > max(0.0, float(ttl)):
                return None
            return value.get("data")
        except Exception:
            return None

    def _write_response_cache(self, key: str, value: Any) -> None:
        try:
            os.makedirs(self.response_cache_dir, exist_ok=True)
            path = self._response_cache_path(key)
            temporary = path + f".{os.getpid()}.tmp"
            with open(temporary, "w", encoding="utf-8") as handle:
                json.dump({"key": key, "storedAt": time.time(), "data": value}, handle, ensure_ascii=False, separators=(",", ":"))
            os.replace(temporary, path)
        except Exception as exc:
            self._log(f"YouTube Music response cache write error: {exc}")

    def _cached(self, key: str, ttl: float, producer):
        now = time.monotonic()
        with self._lock:
            generation = self._cache_generation
            cached = self._cache.get(key)
            if cached and now - cached[0] <= ttl:
                return cached[1]
        disk_value = self._read_response_cache(key, ttl)
        if disk_value is not None:
            with self._lock:
                if generation == self._cache_generation:
                    self._cache[key] = (now, disk_value)
                    return disk_value
        value = producer()
        with self._lock:
            if generation != self._cache_generation:
                return value
            if len(self._cache) >= 180:
                oldest = sorted(self._cache.items(), key=lambda item: item[1][0])[:40]
                for cache_key, _ in oldest:
                    self._cache.pop(cache_key, None)
            self._cache[key] = (now, value)
            self._write_response_cache(key, value)
        return value

    @staticmethod
    def _images(value: Any) -> List[Dict[str, Any]]:
        thumbnails: Any = value if isinstance(value, list) else []
        if isinstance(value, dict):
            thumbnails = value.get("thumbnails") or value.get("thumbnail") or []
            if isinstance(thumbnails, dict):
                thumbnails = thumbnails.get("thumbnails") or []
        if not isinstance(thumbnails, list):
            return []
        result: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for image in thumbnails:
            if not isinstance(image, dict) or not str(image.get("url") or "").strip():
                continue
            original_url = str(image.get("url") or "").strip()
            try:
                width = max(0, int(image.get("width") or 0))
                height = max(0, int(image.get("height") or 0))
            except Exception:
                width = 0
                height = 0
            target_width = 1200
            target_height = 1200
            if width > 0 and height > 0:
                scale = 1200.0 / max(width, height)
                target_width = max(1, int(round(width * scale)))
                target_height = max(1, int(round(height * scale)))
            url = original_url
            if any(host in original_url.lower() for host in ("googleusercontent.com", "ggpht.com")):
                size = f"w{target_width}-h{target_height}"
                if re.search(r"=w\d+(?:-c)?-h\d+", url):
                    url = re.sub(r"=w\d+(?:-c)?-h\d+", f"={size}", url, count=1)
                elif re.search(r"=s\d+", url):
                    url = re.sub(r"=s\d+", "=s1200", url, count=1)
                    target_width = 1200
                    target_height = 1200
                elif "=" not in url.rsplit("/", 1)[-1]:
                    url = f"{url}={size}-l90-rj"
                else:
                    url = re.sub(r"w\d+-h\d+", size, url, count=1)
            if url in seen:
                continue
            seen.add(url)
            entry: Dict[str, Any] = {
                "url": url,
                "width": target_width if url != original_url else width,
                "height": target_height if url != original_url else height,
            }
            # The picture as YouTube Music gave it: the frontend falls back to it when the resized URL does not load
            # (podcast pictures showed the browser's broken-image box).
            if url != original_url:
                entry["fallback"] = original_url
            result.append(entry)
        return result

    @staticmethod
    def _artists(value: Any) -> List[Dict[str, str]]:
        artists = value.get("artists") if isinstance(value, dict) else []
        if not isinstance(artists, list):
            artists = []
        result = [
            {"name": str(artist.get("name") or "").strip(), "id": str(artist.get("id") or "").strip()}
            for artist in artists
            if isinstance(artist, dict) and str(artist.get("name") or "").strip()
        ]
        if result:
            return result
        artist = value.get("artist") if isinstance(value, dict) else None
        if isinstance(artist, dict):
            name = str(artist.get("name") or artist.get("title") or "").strip()
            return [{"name": name, "id": str(artist.get("id") or "").strip()}] if name else []
        name = str(artist or "").strip()
        return [{"name": name, "id": ""}] if name else []

    @staticmethod
    def _display_text(value: Any) -> str:
        if isinstance(value, dict):
            return str(value.get("name") or value.get("title") or value.get("text") or "").strip()
        if isinstance(value, list):
            parts = [YouTubeMusicService._display_text(item) for item in value]
            return ", ".join(part for part in parts if part)
        return str(value or "").strip()

    @staticmethod
    def _duration_ms(value: Any) -> int:
        if not isinstance(value, dict):
            return 0
        try:
            if value.get("duration_seconds") is not None:
                return max(0, int(float(value.get("duration_seconds") or 0) * 1000))
        except Exception:
            pass
        text = str(value.get("duration") or "")
        if re.fullmatch(r"\d+(?::\d+){1,2}", text):
            total = 0
            for part in text.split(":"):
                total = total * 60 + int(part)
            return total * 1000
        return 0

    # ---- Uploads (Core 3.4.25, AI) ----

    # Browse ids of the account's own uploads (vendor/ytmusicapi/mixins/uploads.py): the Uploads library pages and
    # the upload album / artist pages under them.
    UPLOAD_PREFIX = "FEmusic_library_privately_owned_"
    UPLOAD_ALBUM_PREFIX = "FEmusic_library_privately_owned_release_detail"
    UPLOAD_ARTIST_PREFIX = "FEmusic_library_privately_owned_artist_detail"
    UPLOAD_VIDEO_TYPE = "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK"
    UPLOAD_SECTIONS = ("uploaded_tracks", "uploaded_albums", "uploaded_artists")

    @classmethod
    def _is_upload_value(cls, value: Dict[str, Any], browse_id: str) -> bool:
        """Whether a ytmusicapi item is one of the account's uploads: an entityId (parse_uploaded_items), the private
        uploads video type, or an upload browse id on the item, its album or its artists."""
        if str(value.get("entityId") or "").strip() or str(value.get("videoType") or "") == cls.UPLOAD_VIDEO_TYPE:
            return True
        if browse_id.startswith(cls.UPLOAD_PREFIX):
            return True
        album = value.get("album") if isinstance(value.get("album"), dict) else {}
        if str(album.get("id") or "").startswith(cls.UPLOAD_PREFIX):
            return True
        artists = value.get("artists") if isinstance(value.get("artists"), list) else []
        return any(isinstance(artist, dict) and str(artist.get("id") or "").startswith(cls.UPLOAD_PREFIX) for artist in artists)

    def _remember_upload(self, video_id: str) -> None:
        vid = self._watch_id(video_id)
        if not vid:
            return
        with self._lock:
            self._upload_ids.pop(vid, None)
            self._upload_ids[vid] = time.monotonic()
            while len(self._upload_ids) > 5000:
                self._upload_ids.pop(next(iter(self._upload_ids)))

    def _remember_uploads_in(self, value: Any) -> None:
        """Note every upload track in an answer (a cached answer is not normalised again)."""
        items: List[Any] = []
        if isinstance(value, dict):
            for key in ("items", "tracks"):
                if isinstance(value.get(key), list):
                    items.extend(value[key])
        for item in items:
            if isinstance(item, dict) and item.get("isUpload") and item.get("type") == "track":
                self._remember_upload(str(item.get("videoId") or item.get("id") or ""))

    def is_upload(self, video_id: Any) -> bool:
        """Whether `video_id` is one of the account's uploads, as far as this session has seen (the Uploads list kept
        in the library cache counts, so a restart does not forget them)."""
        vid = self._watch_id(video_id)
        if not vid:
            return False
        with self._lock:
            if vid in self._upload_ids:
                return True
            scanned = self._upload_ids_scanned
            self._upload_ids_scanned = True
        if not scanned:
            cached = self._read_library_cache().get("uploaded_tracks")
            if isinstance(cached, dict):
                self._remember_uploads_in(cached.get("payload"))
            with self._lock:
                return vid in self._upload_ids
        return False

    def normalize_item(self, value: Any, forced_type: str = "", upload: bool = False) -> Optional[Dict[str, Any]]:
        if not isinstance(value, dict):
            return None
        result_type = str(forced_type or value.get("resultType") or value.get("type") or "").lower()
        video_id = str(value.get("videoId") or "").strip()
        browse_id = str(value.get("browseId") or value.get("playlistId") or value.get("id") or "").strip()
        if not video_id and browse_id in self.NEW_EPISODES_IDS:
            # Core 3.4.27 (AV3): YouTube Music's own "New Episodes" auto playlist (in Library > Playlists and Your
            # shows, as VLRDPN or RDPN) is an episodes list, which the playlist and podcast pages cannot load: one
            # id, which the frontend opens as the new-episodes list.
            browse_id = "RDPN"
        is_upload = bool(upload) or self._is_upload_value(value, browse_id)
        if result_type == "upload":
            result_type = "track" if video_id else ("artist" if "artist" in browse_id else "album")
        artists = self._artists(value)
        title = self._display_text(value.get("title") or value.get("name") or value.get("artist"))
        if result_type in {"artist", "profile"} and not title and artists:
            title = str(artists[0].get("name") or "").strip()
        if result_type in {"artist", "profile"} and not browse_id and artists:
            browse_id = str(artists[0].get("id") or "").strip()
        # Podcast shows and episodes name their channel/show in "channel" or
        # "podcast" rather than "artists"; surface it as the subtitle.
        podcast_ref = value.get("podcast") if isinstance(value.get("podcast"), dict) else {}
        channel_ref = value.get("channel") if isinstance(value.get("channel"), dict) else {}
        is_episode = result_type == "episode" or str(value.get("videoType") or "") == "MUSIC_VIDEO_TYPE_PODCAST_EPISODE"
        is_podcast_show = result_type == "podcast" or browse_id.startswith("MPSP")
        if not artists and (is_episode or is_podcast_show):
            owner_ref = channel_ref if channel_ref.get("name") else podcast_ref
            owner_name = str(owner_ref.get("name") or "").strip()
            # A show id (MPSP…) is not an artist page; keep the name only.
            owner_id = str(owner_ref.get("id") or "").strip()
            if owner_name:
                artists = [{"name": owner_name, "id": owner_id if owner_id.startswith("UC") else ""}]
        if video_id or result_type in {"song", "video", "track", "episode"}:
            if not video_id or not title:
                return None
            # YouTube greys out private/removed uploads (isAvailable False);
            # they cannot be played, so they are not listed.
            if value.get("isAvailable") is False:
                return None
            album_value = value.get("album") if isinstance(value.get("album"), dict) else {}
            if is_episode and not album_value and podcast_ref:
                # Show the podcast name; no id, since the player opens album ids
                # with the album endpoint, which cannot load a podcast show.
                album_value = {"id": "", "name": podcast_ref.get("name") or ""}
            album = {
                "id": str(album_value.get("id") or ""),
                "name": str(album_value.get("name") or ""),
                "images": self._images(value),
            }
            track = {
                "id": video_id,
                "uri": f"ytmusic:track:{video_id}",
                "type": "track",
                "name": title,
                "duration_ms": self._duration_ms(value),
                "artists": artists,
                "album": album,
                "images": self._images(value),
                "sourceKey": "youtubeMusic",
                "videoId": video_id,
                "is_saved": bool(value.get("inLibrary")),
            }
            # The video type tells a user upload (MUSIC_VIDEO_TYPE_UGC) from a song; the
            # frontend uses it for display only (an "Artist - Title" upload shown split).
            video_type = str(value.get("videoType") or "").strip()
            if video_type:
                track["videoType"] = video_type
            if is_episode:
                track["isPodcast"] = True
                if value.get("date"):
                    track["release_date"] = str(value.get("date") or "")
            if is_upload and not is_episode:
                # An upload: its album and artist ids (when it has any) are private upload pages, opened by get_detail;
                # entityId is the upload's own id beside the videoId that plays it.
                track["isUpload"] = True
                entity_id = str(value.get("entityId") or "").strip()
                if entity_id:
                    track["entityId"] = entity_id
                self._remember_upload(video_id)
            return track
        if result_type in {"album", "single"} or browse_id.startswith("MPRE"):
            kind = "album"
        elif result_type in {"artist", "profile"} or browse_id.startswith("UC"):
            kind = "artist"
        else:
            kind = "playlist"
        if not browse_id or not title:
            return None
        normalized = {
            "id": browse_id,
            "uri": f"ytmusic:{kind}:{browse_id}",
            "type": kind,
            "name": title,
            "description": self._display_text(value.get("description")),
            "artists": artists,
            "images": self._images(value),
            "release_date": str(value.get("year") or ""),
            "owner": {"display_name": self._display_text(value.get("author") or value.get("owner") or channel_ref)},
        }
        if (is_podcast_show or browse_id == "RDPN") and kind == "playlist":
            normalized["isPodcast"] = True
        if is_upload and kind in {"album", "artist"}:
            normalized["isUpload"] = True
        return normalized

    def _normalize_many(self, values: Any, forced_type: str = "", upload: bool = False) -> List[Dict[str, Any]]:
        if not isinstance(values, list):
            return []
        return [item for item in (self.normalize_item(value, forced_type, upload) for value in values) if item]

    def _collect_new_releases(self, client: Any, max_total: int = 40) -> List[Dict[str, Any]]:
        """Public 'New albums & singles' shelf — no authentication required."""
        try:
            with self._request_context(client):
                explore = client.get_explore()
            releases = explore.get("new_releases", []) if isinstance(explore, dict) else []
            return self._normalize_many(releases, "album")[:max_total]
        except Exception as exc:
            self._log(f"YouTube Music new releases unavailable: {exc}")
            return []

    def get_home(self) -> Dict[str, Any]:
        def produce() -> Dict[str, Any]:
            client = self._client_for_request()

            def fetch_shelves() -> Any:
                with self._request_context(client):
                    return client.get_home(limit=8)

            def fetch_playlists() -> List[Dict[str, Any]]:
                if not self._has_auth():
                    return []
                request_client = self._independent_client_for_request(True)
                try:
                    with self._request_context(request_client):
                        values = request_client.get_library_playlists(limit=30)
                    return self._normalize_many(values, "playlist")
                except Exception as exc:
                    if mix_speed_dial.is_auth_failure(exc):
                        self._note_auth(False, "library playlists refused the sign-in")
                    self._log(f"YouTube Music playlists unavailable: {mix_speed_dial.short_error(exc)}")
                    return []

            def fetch_releases() -> List[Dict[str, Any]]:
                request_client = self._independent_client_for_request()
                return self._collect_new_releases(request_client)

            # These endpoints are independent. Separate clients avoid ytmusicapi's
            # non-thread-safe mobile context while cutting cold Home latency from
            # three network round trips in series to one parallel batch.
            with ThreadPoolExecutor(max_workers=3, thread_name_prefix="NowPlaying-YTM-Home") as pool:
                shelves_future = pool.submit(fetch_shelves)
                playlists_future = pool.submit(fetch_playlists)
                releases_future = pool.submit(fetch_releases)
                shelves = shelves_future.result()
                playlists = playlists_future.result()
                new_releases = releases_future.result()
            normalized_shelves = []
            for shelf in shelves if isinstance(shelves, list) else []:
                if not isinstance(shelf, dict):
                    continue
                items = self._normalize_many(shelf.get("contents"))
                if items:
                    normalized_shelves.append({"title": str(shelf.get("title") or ""), "items": items})
            if not playlists and self._auth_seen == "signed_in":
                # Only while YouTube is known to answer as the account: a signed-out home
                # holds generic playlists, which must never be shown as the user's.
                playlists = [item for shelf in normalized_shelves for item in shelf["items"] if item.get("type") == "playlist"][:30]
            return {
                "playlists": {"items": playlists},
                # Both fields intentionally point at the official new-albums shelf.
                # Older frontends read `newForYou`; newer ones use `newReleases`.
                "newForYou": {"items": new_releases},
                "newReleases": {"items": new_releases},
                "sections": normalized_shelves,
            }

        return self._without_unavailable(self._cached("home", 1800.0, produce))

    def search(self, query: str) -> Dict[str, Any]:
        cleaned = str(query or "").strip()[:180]
        if len(cleaned) < 2:
            return {key: {"items": []} for key in ("tracks", "albums", "artists", "playlists", "podcasts", "episodes")}
        def produce() -> Dict[str, Any]:
            # Unfiltered search shelves label the first flex column with the
            # result type ("Song", "Video"), which ytmusicapi surfaces as a fake
            # artist. Filtered searches return clean per-category metadata.
            searches = {
                "tracks": ("songs", "track"),
                "albums": ("albums", "album"),
                "artists": ("artists", "artist"),
                "playlists": ("playlists", "playlist"),
                "podcasts": ("podcasts", "podcast"),
                "episodes": ("episodes", "episode"),
            }
            request_clients = {
                key: self._independent_client_for_request()
                for key in searches
            }

            def fetch_group(request_client: Any, search_filter: str, forced_type: str) -> List[Dict[str, Any]]:
                try:
                    with self._request_context(request_client):
                        values = request_client.search(cleaned, filter=search_filter, limit=20)
                except Exception as exc:
                    self._log(f"YouTube Music search ({search_filter}) error: {type(exc).__name__}: {exc}")
                    values = []
                return self._normalize_many(values, forced_type)[:20]

            groups: Dict[str, List[Dict[str, Any]]] = {}
            signed_in = self._has_auth()
            with ThreadPoolExecutor(max_workers=len(searches) + 1, thread_name_prefix="NowPlaying-YTM-Search") as pool:
                futures = {
                    key: pool.submit(fetch_group, request_clients[key], search_filter, forced_type)
                    for key, (search_filter, forced_type) in searches.items()
                }
                # Core 3.4.25 (AI6): the account's own uploads, searched beside the catalog (signed in only).
                uploads_future = pool.submit(self._search_uploads, cleaned) if signed_in else None
                for key, future in futures.items():
                    groups[key] = future.result()
                groups["uploads"] = uploads_future.result() if uploads_future is not None else []
            return {key: {"items": items} for key, items in groups.items()}

        # v3: results now include the account's uploads; skip older cached shapes.
        result = self._without_unavailable(self._cached(f"search:v3:{cleaned.casefold()}", 900.0, produce))
        self._remember_uploads_in((result.get("uploads") if isinstance(result, dict) else None) or {})
        return result

    def _search_uploads(self, query: str) -> List[Dict[str, Any]]:
        """The account's uploads matching `query`: ytmusicapi's search with scope="uploads" (no filter is allowed
        there); when that fails, the cached Uploads songs matched here by title, artist or album."""
        client = self._independent_client_for_request(True)
        try:
            with self._request_context(client):
                values = client.search(query, scope="uploads", limit=20)
            return self._normalize_many(values, "", upload=True)[:20]
        except Exception as exc:
            self._log(f"YouTube Music uploads search unavailable ({type(exc).__name__}); matching the cached uploads")
        wanted = query.casefold()
        cached = self._read_library_cache().get("uploaded_tracks")
        payload = cached.get("payload") if isinstance(cached, dict) else None
        items = payload.get("items") if isinstance(payload, dict) and isinstance(payload.get("items"), list) else []
        found: List[Dict[str, Any]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            words = " ".join([
                str(item.get("name") or ""),
                " ".join(str(artist.get("name") or "") for artist in item.get("artists") or [] if isinstance(artist, dict)),
                str((item.get("album") or {}).get("name") or "") if isinstance(item.get("album"), dict) else "",
            ]).casefold()
            if wanted in words:
                found.append(item)
            if len(found) >= 20:
                break
        return found

    def find_soundtrack(self, game: str, platform: str = "") -> Dict[str, Any]:
        """Up to three soundtrack albums/playlists for a game, best first (mix_soundtrack ranks them)."""
        title = mix_soundtrack.canonical_game_name(str(game or "")[:180])
        platform = str(platform or "").strip()[:128]
        queries = mix_soundtrack.search_queries(title)
        if len(title) < 2 or not queries:
            return {"game": title, "candidates": [], "confident": False}

        def produce() -> Dict[str, Any]:
            def fetch(query: str, search_filter: str) -> List[Dict[str, Any]]:
                request_client = self._independent_client_for_request()
                try:
                    with self._request_context(request_client):
                        values = request_client.search(query, filter=search_filter, limit=20)
                except Exception as exc:
                    self._log(f"YouTube Music soundtrack search ({search_filter}) error: {type(exc).__name__}: {exc}")
                    return []
                forced = "album" if search_filter == "albums" else "playlist"
                items: List[Dict[str, Any]] = []
                for value in values if isinstance(values, list) else []:
                    item = self.normalize_item(value, forced)
                    if not item or item.get("type") != forced:
                        continue
                    if isinstance(value, dict):
                        item["albumType"] = str(value.get("type") or "") if forced == "album" else ""
                        item["itemCount"] = value.get("itemCount") if forced == "playlist" else None
                    items.append(item)
                return items

            with ThreadPoolExecutor(max_workers=len(queries), thread_name_prefix="NowPlaying-YTM-Soundtrack") as pool:
                futures = [pool.submit(fetch, query, search_filter) for query, search_filter in queries]
                found = [item for future in futures for item in future.result()]
            ranked = mix_soundtrack.rank_candidates(title, found, platform)
            if not ranked["candidates"]:
                # Nothing found is often a failed request: answer it, never cache it.
                raise _NothingToCache(ranked)
            return ranked

        key = f"soundtrack:v1:{mix_soundtrack.normalize_text(title)}|{mix_soundtrack.normalize_text(platform)}"
        try:
            return self._cached(key, 6 * 3600.0, produce)
        except _NothingToCache as empty:
            return empty.value

    # v2: v1 cached "missing" answers from before the fallback chain. v3: v2 may hold a
    # library or quick-picks answer taken while the account-headed shelf was there.
    # v4: v3 may hold a set from a seasonal shelf that only had a strapline.
    # v5: v4 was taken from the web home feed, which has no Speed dial shelf at all.
    SPEED_DIAL_CACHE_KEY = "speeddial:v5"
    _speed_dial_cache_logged: Any = None
    _auth_seen = "unknown"
    _auth_logged = ""
    SIGN_IN_EXPIRED = "YouTube Music sign-in expired — sign in again in Settings"
    SPEED_DIAL_TTL = 1800.0
    # A caller's max_age is clamped to [floor, TTL]: however often the frontend asks, the
    # home feed is fetched at most once a minute.
    SPEED_DIAL_MIN_AGE = 60.0
    # Request timeouts (seconds) for the mobile home and the history, in place of
    # ytmusicapi's 30: a slow answer falls through to the next source instead of holding
    # the grid.
    SPEED_DIAL_HOME_TIMEOUT = 8.0
    SPEED_DIAL_HISTORY_TIMEOUT = 10.0
    # When the mobile home has no Speed dial this time but the real one was seen this
    # recently, it is kept rather than replaced by the history (no flip-flopping).
    SPEED_DIAL_REAL_KEEP = 12 * 3600.0

    def _speed_dial_max_age(self, max_age: Any) -> float:
        try:
            value = float(max_age or 0)
        except (TypeError, ValueError):
            value = 0.0
        if value <= 0 or value != value:
            return self.SPEED_DIAL_TTL
        return min(self.SPEED_DIAL_TTL, max(self.SPEED_DIAL_MIN_AGE, value))

    def _forget_cached(self, key: str) -> None:
        with self._lock:
            self._cache.pop(key, None)
            try:
                path = self._response_cache_path(key)
                if os.path.isfile(path):
                    os.remove(path)
            except Exception as exc:
                self._log(f"YouTube Music cache entry cleanup error: {exc}")

    def _speed_dial_item(self, raw: Dict[str, Any]) -> Dict[str, Any]:
        images = self._images(raw.get("thumbnails") or [])
        originals = [entry for entry in raw.get("thumbnails") or [] if isinstance(entry, dict) and entry.get("url")]
        # The tile shows the largest original (a few hundred pixels); `images` are the
        # upscaled copies the player uses for covers.
        largest = max(originals, key=lambda entry: int(entry.get("width") or 0) * int(entry.get("height") or 0)) if originals else {}
        item: Dict[str, Any] = {
            "type": raw.get("type") or "",
            "id": raw.get("id") or "",
            "title": raw.get("title") or "",
            "subtitle": raw.get("subtitle") or "",
            "thumbnail": str(largest.get("url") or ""),
            "images": images,
            "round": raw.get("type") == "artist",
            "pinned": bool(raw.get("pinned")),
            "browseId": raw.get("browseId") or "",
            "videoId": raw.get("videoId") or "",
            "playlistId": raw.get("playlistId") or "",
            "params": raw.get("params") or "",
        }
        if item["type"] == "episode":
            # Ready to play: podcast resume keys on videoId with isPodcast.
            item["track"] = {
                "id": item["videoId"] or item["id"],
                "uri": f"ytmusic:track:{item['videoId'] or item['id']}",
                "type": "track",
                "name": item["title"],
                "duration_ms": 0,
                "artists": [{"name": item["subtitle"].split(" • ")[-1].strip(), "id": ""}] if item["subtitle"] else [],
                "album": {"id": "", "name": "", "images": images},
                "images": images,
                "sourceKey": "youtubeMusic",
                "videoId": item["videoId"] or item["id"],
                "isPodcast": True,
            }
        return item

    def _client_label(self, client: Any) -> str:
        """The innertube client a request went out with, e.g. "WEB_REMIX (cookie)". No credential."""
        name = ""
        try:
            name = str(client.context["context"]["client"]["clientName"])
        except Exception:
            name = ""
        if not name:
            name = "ANDROID_MUSIC" if self._is_oauth() else "WEB_REMIX"
        return f"{name} ({'oauth' if self._is_oauth() else 'cookie'})"

    # ---- Speed dial: the last good set and the user's pins (JSON files in settings_dir) ----

    def _read_json_file(self, path: str) -> Any:
        try:
            with open(path, "r", encoding="utf-8") as handle:
                return json.load(handle)
        except Exception:
            return None

    def _write_json_file(self, path: str, value: Any) -> bool:
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            temporary = path + ".tmp"
            with open(temporary, "w", encoding="utf-8") as handle:
                json.dump(value, handle, ensure_ascii=False, separators=(",", ":"))
            os.replace(temporary, path)
            return True
        except Exception as exc:
            self._log(f"YouTube Music speed dial file write error: {type(exc).__name__}")
            return False

    def _speed_dial_last_good(self) -> Optional[Dict[str, Any]]:
        for old_path in self._speed_dial_last_good_old_paths:
            try:
                if os.path.isfile(old_path):
                    os.remove(old_path)
                    self._log("YouTube Music speed dial: removed an earlier last good dial (taken from the web home, "
                              "which has no Speed dial shelf)")
            except Exception as exc:
                self._log(f"YouTube Music speed dial last-good cleanup error: {type(exc).__name__}")
        value = self._read_json_file(self.speed_dial_last_good_path)
        if not isinstance(value, dict) or value.get("source") not in mix_speed_dial.GOOD_SOURCES:
            return None
        items = value.get("items")
        if not isinstance(items, list) or not items:
            return None
        return value

    def _remember_speed_dial_last_good(self, result: Dict[str, Any]) -> None:
        self._write_json_file(self.speed_dial_last_good_path, {
            "items": result.get("items") or [], "title": result.get("title") or "",
            "source": result.get("source") or "", "savedAt": time.time()})

    def _forget_speed_dial_last_good(self) -> None:
        self._speed_dial_account_tried = False
        try:
            for path in (self.speed_dial_last_good_path,) + self._speed_dial_last_good_old_paths:
                if os.path.isfile(path):
                    os.remove(path)
        except Exception as exc:
            self._log(f"YouTube Music speed dial last-good cleanup error: {type(exc).__name__}")

    def _speed_dial_account(self) -> Dict[str, str]:
        """{"name", "photo"} of the signed-in account, for recognising its own home shelf.
        From the profile stored at sign-in; fetched once per session when it lacks a name.
        Compared in memory only: never logged."""
        profile = self.settings.get("profile") if isinstance(self.settings.get("profile"), dict) else {}
        if not str(profile.get("accountName") or "").strip() and not self._speed_dial_account_tried:
            self._speed_dial_account_tried = True
            try:
                client = self._independent_client_for_request(True)
                with self._request_context(client):
                    fetched = client.get_account_info()
                if isinstance(fetched, dict) and fetched.get("accountName"):
                    with self._lock:
                        self.settings["profile"] = fetched
                        self._save_settings()
                    profile = fetched
                    self._log("YouTube Music speed dial: account info fetched to recognise the account's own shelf")
            except Exception as exc:
                self._log(f"YouTube Music speed dial: account info unavailable ({type(exc).__name__}); "
                          f"the Speed dial shelf is recognised by its title, picture and pin entries only")
        return {"name": str(profile.get("accountName") or ""), "photo": str(profile.get("accountPhotoUrl") or "")}

    MAX_SPEED_DIAL_PINS = mix_speed_dial.MAX_ITEMS

    @staticmethod
    def _clean_pin(value: Any) -> Optional[Dict[str, Any]]:
        if not isinstance(value, dict):
            return None
        kind = str(value.get("type") or "")
        item_id = str(value.get("id") or "").strip()[:200]
        title = str(value.get("title") or "").strip()[:300]
        if kind not in mix_speed_dial.ITEM_TYPES or not item_id or not title:
            return None
        clean: Dict[str, Any] = {"type": kind, "id": item_id, "title": title}
        for key, limit in (("subtitle", 300), ("thumbnail", 2000), ("browseId", 200), ("videoId", 64),
                           ("playlistId", 200), ("params", 200)):
            clean[key] = str(value.get(key) or "")[:limit]
        images = value.get("images")
        clean["images"] = [{k: image[k] for k in ("url", "width", "height") if k in image}
                           for image in images if isinstance(image, dict) and isinstance(image.get("url"), str)][:4] \
            if isinstance(images, list) else []
        clean["round"] = bool(value.get("round"))
        clean["pinned"] = True
        if isinstance(value.get("track"), dict):
            clean["track"] = value["track"]
        return clean

    def get_speed_dial_pins(self) -> List[Dict[str, Any]]:
        """The user's pinned speed dial items, in pin order (never touched by a refresh)."""
        value = self._read_json_file(self.speed_dial_pins_path)
        items = value.get("items") if isinstance(value, dict) else None
        pins: List[Dict[str, Any]] = []
        seen = set()
        for entry in items if isinstance(items, list) else []:
            clean = self._clean_pin(entry)
            if clean and (clean["type"], clean["id"]) not in seen:
                seen.add((clean["type"], clean["id"]))
                pins.append(clean)
        return pins[:self.MAX_SPEED_DIAL_PINS]

    def set_speed_dial_pins(self, items: Any) -> List[Dict[str, Any]]:
        """Replaces the pins (in the given order) and answers what was saved."""
        pins: List[Dict[str, Any]] = []
        seen = set()
        for entry in items if isinstance(items, list) else []:
            clean = self._clean_pin(entry)
            if clean and (clean["type"], clean["id"]) not in seen:
                seen.add((clean["type"], clean["id"]))
                pins.append(clean)
        pins = pins[:self.MAX_SPEED_DIAL_PINS]
        self._write_json_file(self.speed_dial_pins_path, {"items": pins})
        self._log(f"YouTube Music speed dial: pins saved, count={len(pins)}")
        return pins

    # ---- Release days (Core's Canon Events, mix_releases.py) ----

    RELEASES_CHECK_EVERY_S = 6 * 3600

    def _releases_state(self) -> Dict[str, Any]:
        return mix_releases.clean_state(self._read_json_file(self.releases_path))

    def _check_followed_releases(self, today: Any) -> Tuple[Dict[str, Any], List[str], int]:
        """One check of the followed artists' pages. Answers the new state, today's fresh keys and the artists read."""
        client = self._client_for_request(True)
        with self._request_context(client):
            subscriptions = client.get_library_subscriptions(limit=100)
        artists = mix_releases.followed_artists(subscriptions)

        def read(artist: Tuple[str, str]) -> List[Dict[str, Any]]:
            request_client = self._independent_client_for_request(True)
            try:
                with self._request_context(request_client):
                    page = request_client.get_artist(artist[0])
                return mix_releases.releases_from_artist(artist[1], page)
            except Exception as exc:
                self._log(f"YouTube Music releases: one artist page unavailable ({mix_speed_dial.short_error(exc)})")
                return []

        found: List[Dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=4, thread_name_prefix="NowPlaying-YTM-Releases") as pool:
            for releases in pool.map(read, artists):
                found.extend(releases)
        state, fresh = mix_releases.track_releases(self._releases_state(), found, today)
        return state, fresh, len(artists)

    def get_new_releases(self, refresh: bool = False) -> Dict[str, Any]:
        """The followed artists' releases that are Out now, as speed dial tiles, and the keys first seen today.

        Checks YouTube Music at most every RELEASES_CHECK_EVERY_S (refresh=True checks now); between checks it
        answers from the stored state, so a release stays Out now for its week whatever happens to the network.
        Never raises: signed out or failing, it answers what the stored state holds. The log line carries counts
        only, never a title, an artist or an id.
        """
        today = datetime.date.today()
        with self._releases_lock:
            stored = self._read_json_file(self.releases_path)
            state = mix_releases.clean_state(stored)
            checked_at = stored.get("checkedAt") if isinstance(stored, dict) else 0
            checked_at = checked_at if isinstance(checked_at, (int, float)) else 0
            fresh: List[str] = []
            due = refresh or time.time() - checked_at >= self.RELEASES_CHECK_EVERY_S
            if due and self._has_auth() and not self._auth_expired():
                try:
                    state, fresh, artists = self._check_followed_releases(today)
                    self._write_json_file(self.releases_path, {**state, "checkedAt": time.time()})
                    self._log(f"YouTube Music releases: checked {artists} followed artists, {len(fresh)} new today")
                except Exception as exc:
                    if mix_speed_dial.is_auth_failure(exc):
                        self._note_auth(False, "followed artists refused the sign-in")
                    self._log(f"YouTube Music releases: check failed ({mix_speed_dial.short_error(exc)})")
            items = mix_releases.out_now(state, today)
        return {"items": items, "fresh": [key for key in fresh if any(item["releaseKey"] == key for item in items)]}

    def dismiss_release(self, key: Any) -> Dict[str, Any]:
        """Takes a release off the speed dial's Out now place; answers the tiles still Out now."""
        with self._releases_lock:
            stored = self._read_json_file(self.releases_path)
            checked_at = stored.get("checkedAt", 0) if isinstance(stored, dict) else 0
            state = mix_releases.dismiss(stored, key)
            self._write_json_file(self.releases_path, {**state, "checkedAt": checked_at})
            items = mix_releases.out_now(state, datetime.date.today())
        return {"items": items, "fresh": []}

    @staticmethod
    @contextlib.contextmanager
    def _request_timeout(client: Any, seconds: float):
        """Every request `client` sends inside the block times out after `seconds`.

        ytmusicapi's session wraps requests' Session.request in a partial with timeout=30;
        a further partial overrides it for this request-local client only."""
        session = getattr(client, "_session", None)
        original = getattr(session, "request", None) if session is not None else None
        if original is None:
            yield
            return
        session.request = functools.partial(original, timeout=seconds)
        try:
            yield
        finally:
            session.request = original

    @staticmethod
    def _short_failure(exc: BaseException) -> str:
        """An exception for the log: its type and the first line of its text, cut short
        (a server error's status line). No response body, credential or personal data."""
        first = str(exc).strip().splitlines()[0] if str(exc).strip() else ""
        text = mix_speed_dial.short_error(Exception(first), 100) if first else ""
        return f"{type(exc).__name__}: {text}" if text else type(exc).__name__

    def _speed_dial_from_mobile_home(self, account: Dict[str, str]) -> Dict[str, Any]:
        """Step 1: the home feed as the Android app asks for it, and its Speed dial shelf.

        {"items", "failed", "log"}: failed is True when the request itself failed (network,
        HTTP error), so nothing at all was learned. log is a structural phrase for the log
        line: the client, whether YouTube answered as the signed-in account, the shelf count,
        and the chosen shelf's position, layout and identity signals; nothing personal."""
        client = self._independent_client_for_request(True)
        if not hasattr(client, "as_mobile"):
            return {"items": [], "failed": True, "log": "mobile home unavailable (client has no mobile mode)"}
        pages = 0
        try:
            with client.as_mobile(), self._request_timeout(client, self.SPEED_DIAL_HOME_TIMEOUT):
                label = self._client_label(client)
                response = client._send_request("browse", {"browseId": "FEmusic_home"})
                signed_in = mix_speed_dial.logged_in(response)
                rows = list(mix_speed_dial.home_rows(response))
                shelf = mix_speed_dial.find_speed_dial(rows, account=account)
                token = mix_speed_dial.continuation_token(response)
                while not shelf["found"] and signed_in is not False and token and pages < mix_speed_dial.MAX_CONTINUATION_PAGES:
                    try:
                        page = client._send_request("browse", {}, additionalParams=f"&ctoken={token}&continuation={token}")
                    except Exception as exc:
                        self._log(f"YouTube Music speed dial: mobile home continuation failed ({self._short_failure(exc)})")
                        break
                    pages += 1
                    more = mix_speed_dial.continuation_rows(page)
                    if not more:
                        break
                    rows.extend(more)
                    shelf = mix_speed_dial.find_speed_dial(rows, account=account)
                    token = mix_speed_dial.continuation_token(page)
        except Exception as exc:
            return {"items": [], "failed": True, "log": f"mobile home request failed ({self._short_failure(exc)})"}
        self._note_auth(signed_in, "home feed answered " + ("signed in" if signed_in else "signed out"))
        state = {True: "yes", False: "no", None: "unknown"}[signed_in]
        head = f"mobile home: client={label}, logged_in={state}, shelves={len(rows)}, pages={pages}"
        if signed_in is False:
            # An anonymous answer holds only generic shelves: nothing in it is the account's.
            return {"items": [], "failed": False, "log": f"{head}, answered signed out (not used)"}
        if not shelf["found"]:
            try:
                self._log("YouTube Music speed dial: mobile home structure (no Speed dial shelf): "
                          + mix_speed_dial.format_summary(mix_speed_dial.summarize_home(response)))
            except Exception as exc:
                self._log(f"YouTube Music speed dial: mobile home structure unavailable: {type(exc).__name__}")
            return {"items": [], "failed": False, "log": f"{head}, speed dial shelf=none"}
        where = (f"speed dial shelf=#{shelf['index']} {shelf['kind']} perColumn={shelf['perColumn']} "
                 f"tiles={shelf['tiles']} signals={','.join(shelf['signals'])}")
        items = [self._speed_dial_item(raw) for raw in shelf["items"]]
        return {"items": items, "failed": False, "log": f"{head}, {where}, playable={len(items)}"}

    ARTIST_PICTURE_TTL = 7 * 86400.0

    def _artist_pictures(self, client: Any, candidates: List[Dict[str, str]]) -> Dict[str, Any]:
        """The artists' own pictures (channel id -> thumbnails) for history artist tiles,
        from the artist page ytmusicapi already reads; cached for a week per artist. An
        artist whose page fails or has no picture is left out (no tile)."""
        pictures: Dict[str, Any] = {}
        for candidate in candidates:
            channel = str(candidate.get("id") or "")
            if not channel:
                continue

            def produce(channel: str = channel) -> Any:
                with self._request_context(client), self._request_timeout(client, self.SPEED_DIAL_HISTORY_TIMEOUT):
                    page = client.get_artist(channel)
                thumbnails = page.get("thumbnails") if isinstance(page, dict) else None
                return [entry for entry in thumbnails if isinstance(entry, dict) and entry.get("url")] \
                    if isinstance(thumbnails, list) else []

            try:
                thumbnails = self._cached(f"artist-picture:{channel}", self.ARTIST_PICTURE_TTL, produce)
            except Exception:
                thumbnails = []
            if thumbnails:
                pictures[channel] = thumbnails
        return pictures

    def _speed_dial_from_history(self) -> Dict[str, Any]:
        """Step 2: the dial built from the listening history (newest first).

        {"items", "failed", "auth_failed", "log"}; log holds counts only."""
        client = self._independent_client_for_request(True)
        try:
            with self._request_context(client), self._request_timeout(client, self.SPEED_DIAL_HISTORY_TIMEOUT):
                tracks = client.get_history()
        except Exception as exc:
            auth = mix_speed_dial.is_auth_failure(exc)
            if auth:
                self._note_auth(False, "history refused the sign-in")
            return {"items": [], "failed": True, "auth_failed": auth,
                    "log": f"history unavailable ({type(exc).__name__}{', signed out' if auth else ''})"}
        self._note_auth(True, "history answered")
        pictures = self._artist_pictures(client, mix_speed_dial.history_artist_candidates(tracks))
        raw_items, counts = mix_speed_dial.history_items(tracks, artist_images=pictures)
        items = []
        for raw in raw_items:
            item = self._speed_dial_item(raw)
            if item["type"] == "artist":
                item["round"] = True
            items.append(item)
        log = (f"history: tracks={counts['tracks']}, albums={counts['album']}, songs={counts['song']}, "
               f"episodes={counts['episode']}, artists={counts['artist']}")
        return {"items": items, "failed": False, "auth_failed": False, "log": log}

    # ---- Sign-in state ----
    # "signed_in" / "expired" are what YouTube's answers last showed while a sign-in is
    # stored; "signed_out" when none is stored; "unknown" until an answer says. Logged once
    # per change, with a fixed reason phrase only (never cookies, headers or account data).

    def _note_auth(self, signed_in: Optional[bool], why: str) -> None:
        if signed_in is None or not self._has_auth():
            return
        state = "signed_in" if signed_in else "expired"
        with self._lock:
            self._auth_seen = state
        self._log_auth_state(state, why)

    def _log_auth_state(self, state: str, why: str = "") -> None:
        with self._lock:
            if state == self._auth_logged:
                return
            self._auth_logged = state
        self._log(f"YouTube Music sign-in state: {state}" + (f" ({why})" if why else ""))

    def auth_state(self) -> Dict[str, Any]:
        """{"state": "signed_in" | "expired" | "signed_out" | "unknown"}; no request is sent."""
        state = self._auth_seen if self._has_auth() else "signed_out"
        self._log_auth_state(state, "" if state != "signed_out" else "no sign-in stored")
        return {"state": state}

    def _auth_expired(self) -> bool:
        return self._has_auth() and self._auth_seen == "expired"

    def get_speed_dial(self, refresh: bool = False, max_age: Any = 0) -> Dict[str, Any]:
        """The Speed dial grid. Never raises: empty with a reason instead.

        Sources, in order (mix_speed_dial's docstring has the why):
          1. "speed_dial": the Speed dial shelf of the home feed as the YouTube Music
             Android app asks for it, recognised by its identity, never its position;
          2. "history": built from the listening history's most recent distinct albums,
             songs, episodes and often played artists;
          3. "cached": the last good dial, when neither gave anything this time (or when
             the real Speed dial was seen within SPEED_DIAL_REAL_KEEP and only the history
             answered).
        Quick picks, charts, popular or other generic shelves are never used. reason: ""
        (items found), "signed_out", "missing" (nothing to show, no last good dial) or
        "error" (every source failed and no last good dial; not cached). Cached for at
        most 30 minutes; max_age (seconds, clamped to 1-30 minutes) fetches again once the
        cached answer is older than that, and refresh=True fetches again whatever its age.
        Every fetch logs one line with the source and counts, and the chosen shelf's
        position and identity signals; no titles, names, ids or account details.
        """
        empty = lambda reason, **extra: {"items": [], "reason": reason, "title": "", "source": "", "fetchedAt": 0, **extra}
        if not self._has_auth():
            self._log("YouTube Music speed dial: called; not signed in, nothing fetched (reason=signed_out)")
            return empty("signed_out")
        key = self.SPEED_DIAL_CACHE_KEY
        ttl = self._speed_dial_max_age(max_age)
        if refresh or self._auth_expired():
            # While the sign-in is known to have expired, a held dial is never served: each
            # call asks again, so signing in again shows the account's dial at once.
            self._forget_cached(key)
        fetched = {"done": False}

        def produce() -> Dict[str, Any]:
            fetched["done"] = True
            called = f"refresh={'yes' if refresh else 'no'}, max_age={int(ttl)}s"
            account = self._speed_dial_account()
            mobile = self._speed_dial_from_mobile_home(account)
            if mobile["items"]:
                result = {"items": mobile["items"], "reason": "", "title": "Speed dial",
                          "source": mix_speed_dial.SOURCE_SPEED_DIAL, "fetchedAt": time.time()}
                self._remember_speed_dial_last_good(result)
                self._log(f"YouTube Music speed dial: source=speed_dial, items={len(result['items'])} ({called}); "
                          f"{mobile['log']}; saved as the last good dial")
                return result
            last = self._speed_dial_last_good()
            age = max(0, int(time.time() - float(last.get("savedAt") or 0))) if last else 0

            def keep_last(why: str, logs: List[str]) -> Dict[str, Any]:
                assert last is not None
                self._log(f"YouTube Music speed dial: source=cached, items={len(last['items'])} ({called}); "
                          f"{'; '.join(logs)}; kept the last good dial (from {last['source']}, age={age}s): {why}")
                return {"items": last["items"], "reason": "", "title": str(last.get("title") or ""),
                        "source": mix_speed_dial.SOURCE_CACHED, "fetchedAt": time.time()}

            history = self._speed_dial_from_history()
            if not history["items"] and self._auth_expired():
                # YouTube answered as nobody: show the sign-in message, not a stale or generic dial.
                self._log(f"YouTube Music speed dial: source=none, items=0 ({called}); {mobile['log']}; {history['log']} "
                          f"(reason=signed_out: the sign-in has expired; nothing is shown)")
                return empty("signed_out", expired=True)
            if history["items"]:
                if last and last.get("source") == mix_speed_dial.SOURCE_SPEED_DIAL and age <= self.SPEED_DIAL_REAL_KEEP:
                    return keep_last("the real Speed dial is recent, so the history does not replace it",
                                     [mobile["log"], history["log"]])
                result = {"items": history["items"], "reason": "", "title": "",
                          "source": mix_speed_dial.SOURCE_HISTORY, "fetchedAt": time.time()}
                self._remember_speed_dial_last_good(result)
                self._log(f"YouTube Music speed dial: source=history, items={len(result['items'])} ({called}); "
                          f"{mobile['log']}; {history['log']}; saved as the last good dial")
                return result
            if last:
                return keep_last("no Speed dial shelf and no history items this time", [mobile["log"], history["log"]])
            if mobile["failed"] and history["failed"]:
                raise RuntimeError(f"{mobile['log']}; {history['log']}")
            self._log(f"YouTube Music speed dial: source=none, items=0 ({called}); {mobile['log']}; {history['log']} "
                      f"(reason=missing: no Speed dial shelf, no history items and no last good dial; nothing generic is shown)")
            return empty("missing")

        try:
            result = self._cached(key, ttl, produce)
        except Exception as exc:
            self._log(f"YouTube Music speed dial unavailable: source=none, items=0 "
                      f"(refresh={'yes' if refresh else 'no'}, max_age={int(ttl)}s; reason=error, not cached: {exc})")
            return empty("error", error=str(exc))
        if not fetched["done"]:
            stamp = (result.get("source"), result.get("fetchedAt"), len(result.get("items") or []))
            if stamp != self._speed_dial_cache_logged:
                self._speed_dial_cache_logged = stamp
                self._log(f"YouTube Music speed dial: called; served from the cache (max_age={int(ttl)}s): "
                          f"source={result.get('source') or 'none'}, items={len(result.get('items') or [])}, "
                          f"reason={result.get('reason') or 'ok'}")
        return result

    @staticmethod
    def _watch_track(value: Any) -> Any:
        """A get_watch_playlist track in the shape normalize_item reads."""
        if not isinstance(value, dict):
            return value
        track = dict(value)
        if track.get("length") and not track.get("duration"):
            track["duration"] = track.get("length")
        return track

    def get_speed_dial_queue(self, item: Dict[str, Any]) -> Dict[str, Any]:
        """Tracks for a song, mix or artist tile: {"tracks", "mode", "playlistId"}.

        Albums, playlists, podcasts and episodes are played by the frontend through the
        existing detail paths and are refused here.
        """
        request = mix_speed_dial.queue_request(item)
        mode = request.get("mode")
        if mode == "none":
            raise RuntimeError("Invalid YouTube Music item")
        client = self._independent_client_for_request()

        def watch(video_id: str, playlist_id: str, radio: bool = False, shuffle: bool = False) -> Dict[str, Any]:
            with self._request_context(client):
                value = client.get_watch_playlist(videoId=video_id or None, playlistId=playlist_id or None,
                                                  limit=50, radio=radio, shuffle=shuffle)
            raw = value.get("tracks") if isinstance(value, dict) else []
            tracks = self._normalize_many([self._watch_track(entry) for entry in raw or []], "track")
            return {"tracks": tracks, "mode": "radio", "playlistId": str((value or {}).get("playlistId") or playlist_id or "")}

        if mode == "watch":
            result = watch(request.get("videoId", ""), request.get("playlistId", ""),
                           bool(request.get("radio")), bool(request.get("shuffle")))
        else:
            channel_id = str(request.get("channelId") or "")
            with self._request_context(client):
                artist = client.get_artist(channel_id)
            artist = artist if isinstance(artist, dict) else {}
            result = {"tracks": [], "mode": "radio", "playlistId": ""}
            for playlist_id in (artist.get("radioId"), artist.get("shuffleId")):
                if playlist_id:
                    try:
                        result = watch("", str(playlist_id), shuffle=playlist_id == artist.get("shuffleId"))
                    except Exception as exc:
                        self._log(f"YouTube Music artist queue {playlist_id} unavailable: {exc}")
                    if result["tracks"]:
                        break
            if not result["tracks"]:
                songs = artist.get("songs") if isinstance(artist.get("songs"), dict) else {}
                result = {"tracks": self._normalize_many(songs.get("results") or [], "track"), "mode": "top", "playlistId": ""}
        return self._without_unavailable(result)

    @staticmethod
    def _watch_id(value: Any) -> str:
        return re.sub(r"[^A-Za-z0-9_-]", "", str(value or ""))[:64]

    def get_up_next(self, request: Dict[str, Any]) -> Dict[str, Any]:
        """More songs after the queue, as YouTube Music's "Up next": {"tracks", "playlistId"}.

        request: {"videoId": the last queued song, "playlistId": the watch playlist to
        continue (a song radio RDAMVM..., a radio already returned, or an album or
        playlist id with "radio": true for its radio), "exclude": ids already queued}.
        Only songs not in `exclude` are returned. When that watch playlist has nothing
        new, the last song's own radio (RDAMVM + id) is tried. Never returns episodes.
        """
        request = request if isinstance(request, dict) else {}
        video_id = self._watch_id(request.get("videoId"))
        playlist_id = self._watch_id(request.get("playlistId"))
        if playlist_id.startswith("VL"):
            playlist_id = playlist_id[2:]
        radio = bool(request.get("radio")) and bool(playlist_id)
        raw_exclude = request.get("exclude") if isinstance(request.get("exclude"), list) else []
        exclude = {self._watch_id(entry) for entry in raw_exclude[:1000]} - {""}
        if not video_id and not playlist_id:
            raise RuntimeError("Invalid YouTube Music item")
        client = self._independent_client_for_request()
        song_radio = "RDAMVM" + video_id if video_id else ""
        attempts = [(video_id, playlist_id or song_radio, radio)]
        if song_radio and (playlist_id or song_radio) != song_radio:
            attempts.append((video_id, song_radio, False))
        for attempt_video, attempt_playlist, attempt_radio in attempts:
            try:
                with self._request_context(client):
                    value = client.get_watch_playlist(videoId=attempt_video or None, playlistId=attempt_playlist or None,
                                                      limit=50, radio=attempt_radio)
            except Exception as exc:
                self._log(f"YouTube Music up next {attempt_playlist} unavailable: {exc}")
                continue
            raw = value.get("tracks") if isinstance(value, dict) else []
            tracks = self._without_unavailable(self._normalize_many([self._watch_track(entry) for entry in raw or []], "track"))
            fresh: List[Dict[str, Any]] = []
            seen = set(exclude)
            for track in tracks:
                track_id = str(track.get("videoId") or track.get("id") or "")
                if not track_id or track_id in seen or track.get("isPodcast"):
                    continue
                seen.add(track_id)
                fresh.append(track)
            if fresh:
                returned = self._watch_id((value or {}).get("playlistId")) or attempt_playlist
                return {"tracks": fresh, "playlistId": returned}
        return {"tracks": [], "playlistId": playlist_id or song_radio}

    # ---- Lyrics (Core 3.4.26 AN4) ----

    LYRICS_TTL = 30 * 86400.0
    NO_LYRICS_TTL = 86400.0
    LYRICS_MAX_LINES = 400
    LYRICS_MAX_CHARS = 300

    @classmethod
    def _lyric_text(cls, value: Any) -> str:
        return " ".join(str(value or "").replace("\u200b", "").split())[:cls.LYRICS_MAX_CHARS]

    @classmethod
    def _lyrics_answer(cls, vid: str, raw: Any) -> Dict[str, Any]:
        """ytmusicapi's get_lyrics answer as {"videoId", "status": "timed" | "plain" | "none", "lines", "source"}.

        Timed lines are {"text", "start", "end"} in milliseconds, in order; plain lines are {"text"}. Blank lines stay
        (verse breaks) but never lead or trail."""
        none = {"videoId": vid, "status": "none", "lines": [], "source": ""}
        if not isinstance(raw, dict):
            return none
        source = cls._lyric_text(raw.get("source"))
        lyrics = raw.get("lyrics")
        lines: List[Dict[str, Any]] = []
        status = "none"
        if raw.get("hasTimestamps") and isinstance(lyrics, list):
            for entry in lyrics:
                get = entry.get if isinstance(entry, dict) else (lambda key, entry=entry: getattr(entry, key, None))
                try:
                    start = int(get("start_time") or 0)
                    end = int(get("end_time") or 0)
                except (TypeError, ValueError):
                    continue
                lines.append({"text": cls._lyric_text(get("text")), "start": max(0, start), "end": max(start, end)})
            lines.sort(key=lambda line: line["start"])
            status = "timed"
        elif isinstance(lyrics, str):
            lines = [{"text": cls._lyric_text(line)} for line in lyrics.replace("\r\n", "\n").split("\n")]
            status = "plain"
        while lines and not lines[0]["text"]:
            lines.pop(0)
        while lines and not lines[-1]["text"]:
            lines.pop()
        if not lines:
            return none
        return {"videoId": vid, "status": status, "lines": lines[:cls.LYRICS_MAX_LINES], "source": source}

    def get_lyrics(self, video_id: Any) -> Dict[str, Any]:
        """The playing song's lyrics: get_watch_playlist(videoId) names the lyrics page, get_lyrics reads it (timed
        when YouTube Music has timestamps, else plain text). Cached per videoId. Asked without the sign-in (lyrics
        are public), so no credential is ever sent or logged for them; an upload has none."""
        vid = self._watch_id(video_id)
        if not vid or self.is_upload(vid):
            return {"videoId": vid, "status": "none", "lines": [], "source": ""}
        now = time.time()
        with self._lock:
            known = self._lyrics_cache.get(vid)
        if known:
            ttl = self.NO_LYRICS_TTL if known[1].get("status") == "none" else self.LYRICS_TTL
            if now - known[0] <= ttl:
                return known[1]
        key = "lyrics-v1:" + vid
        stored = self._read_response_cache(key, self.LYRICS_TTL)
        if isinstance(stored, dict) and stored.get("videoId") == vid and stored.get("status") in {"timed", "plain"}:
            with self._lock:
                self._lyrics_cache[vid] = (now, stored)
            return stored
        stored_none = self._read_response_cache(key + ":none", self.NO_LYRICS_TTL)
        if isinstance(stored_none, dict) and stored_none.get("videoId") == vid:
            with self._lock:
                self._lyrics_cache[vid] = (now, stored_none)
            return stored_none
        client = self._independent_client_for_request(False)
        try:
            watch = client.get_watch_playlist(videoId=vid, limit=1)
            browse_id = str((watch or {}).get("lyrics") or "") if isinstance(watch, dict) else ""
            raw: Any = None
            if browse_id:
                try:
                    raw = client.get_lyrics(browse_id, timestamps=True)
                except Exception:
                    raw = client.get_lyrics(browse_id, timestamps=False)
        except Exception as exc:
            self._log(f"YouTube Music lyrics unavailable ({type(exc).__name__}: {mix_speed_dial.short_error(exc)})")
            raise RuntimeError("Lyrics unavailable") from None
        answer = self._lyrics_answer(vid, raw)
        with self._lock:
            self._lyrics_cache[vid] = (now, answer)
            while len(self._lyrics_cache) > 200:
                self._lyrics_cache.pop(next(iter(self._lyrics_cache)))
        self._write_response_cache(key if answer["status"] != "none" else key + ":none", answer)
        return answer

    # ---- Like (Core 3.4.23 review) ----

    LIKE_STATE_TTL = 900.0

    def get_like_status(self, video_id: Any, upload: bool = False) -> Dict[str, Any]:
        """Whether the account likes a song: {"videoId", "liked": True | False | None}.

        None means unknown (signed out, or YouTube Music did not say). The rating is read from the song's watch
        playlist (its first track carries "likeStatus"), at most once per song every 15 minutes, and a rating set
        here answers at once.
        """
        vid = self._watch_id(video_id)
        if not vid or not self._has_auth():
            return {"videoId": vid, "liked": None}
        if upload or self.is_upload(vid):
            # Core 3.4.25 (AI5): an upload's heart is its membership of the "Liked Uploads" playlist.
            return self.upload_like_status(vid)
        now = time.monotonic()
        with self._lock:
            known = self._like_state.get(vid)
        if known and now - known[0] < self.LIKE_STATE_TTL:
            return {"videoId": vid, "liked": known[1]}
        client = self._independent_client_for_request(True)
        try:
            with self._request_context(client):
                value = client.get_watch_playlist(videoId=vid, limit=1)
        except Exception as exc:
            if mix_speed_dial.is_auth_failure(exc):
                self._note_auth(False, "like status refused the sign-in")
            self._log(f"YouTube Music like status unavailable ({type(exc).__name__}: {mix_speed_dial.short_error(exc)})")
            return {"videoId": vid, "liked": None}
        status = ""
        for track in (value.get("tracks") if isinstance(value, dict) else None) or []:
            if isinstance(track, dict) and str(track.get("videoId") or "") == vid:
                status = str(track.get("likeStatus") or "").upper()
                break
        liked: Optional[bool] = True if status == "LIKE" else False if status in {"INDIFFERENT", "DISLIKE"} else None
        if liked is not None:
            with self._lock:
                self._like_state[vid] = (now, liked)
                while len(self._like_state) > 400:
                    self._like_state.pop(next(iter(self._like_state)))
        return {"videoId": vid, "liked": liked}

    def rate_song(self, video_id: Any, liked: Any, upload: bool = False) -> Dict[str, Any]:
        """Like a song (liked True) or remove the rating (False) with ytmusicapi's rate_song: {"videoId", "liked"}.
        An upload is never rated: its like is its membership of the "Liked Uploads" playlist (like_upload)."""
        vid = self._watch_id(video_id)
        if not vid:
            raise RuntimeError("Invalid YouTube Music item")
        if not self._has_auth():
            raise RuntimeError(self.SIGN_IN_EXPIRED)
        if upload or self.is_upload(vid):
            return self.like_upload(vid, liked)
        self._ensure_imports()
        from ytmusicapi.models.content.enums import LikeStatus

        wanted = bool(liked)
        client = self._client_for_request(True)
        try:
            with self._request_context(client):
                client.rate_song(vid, LikeStatus.LIKE if wanted else LikeStatus.INDIFFERENT)
        except Exception as exc:
            if mix_speed_dial.is_auth_failure(exc):
                self._note_auth(False, "rating refused the sign-in")
                raise RuntimeError(self.SIGN_IN_EXPIRED) from None
            raise
        with self._lock:
            self._like_state[vid] = (time.monotonic(), wanted)
        # Liked Music changed: its cached list is stale.
        for key in ("detail:playlist:LM", "detail:playlist:VLLM"):
            self._forget_cached(key)
        return {"videoId": vid, "liked": wanted}

    # ---- Liked Uploads (Core 3.4.25, AI5) ----
    #
    # YouTube Music cannot rate an upload the way it rates a song, so a heart on an upload adds it to (or removes it
    # from) a private playlist of the account's own, "Liked Uploads". It is created once, on the first upload liked
    # here, and its id is kept in the settings beside the account it belongs to. It is only ever found by that id: a
    # playlist the user made with the same title is never taken for it. No playlist id is written to the log.

    LIKED_UPLOADS_TITLE = "Liked Uploads"
    LIKED_UPLOADS_DESCRIPTION = "Uploads you liked in Awesome Mix."
    LIKED_UPLOADS_TTL = 300.0

    def _liked_uploads_account(self) -> str:
        """The signed-in account the cached playlist id belongs to, as a digest (the name is not stored twice)."""
        profile = self.settings.get("profile") if isinstance(self.settings.get("profile"), dict) else {}
        name = str(profile.get("channelHandle") or profile.get("accountName") or "")
        return hashlib.sha256(name.encode("utf-8")).hexdigest()[:24]

    def liked_uploads_playlist_id(self) -> str:
        """The "Liked Uploads" playlist id created here for this account, or ""."""
        record = self.settings.get("liked_uploads")
        if not isinstance(record, dict) or record.get("account") != self._liked_uploads_account():
            return ""
        return self._watch_id(record.get("playlistId"))

    def _keep_liked_uploads_playlist_id(self, playlist_id: str) -> None:
        with self._lock:
            if playlist_id:
                self.settings["liked_uploads"] = {"playlistId": playlist_id, "account": self._liked_uploads_account()}
            else:
                self.settings.pop("liked_uploads", None)
            self._liked_uploads_members_cache = None
            self._save_settings()

    @staticmethod
    def _playlist_gone(exc: BaseException) -> bool:
        text = " ".join(str(exc).split()).casefold()
        return "http 404" in text or "not found" in text or "does not exist" in text

    def _liked_uploads_members(self, client: Any, refresh: bool = False) -> Dict[str, str]:
        """{videoId: setVideoId} of the "Liked Uploads" playlist ({} when there is none yet). A playlist that is gone
        (deleted on YouTube Music) is forgotten, so the next like creates a new one."""
        playlist_id = self.liked_uploads_playlist_id()
        if not playlist_id:
            return {}
        now = time.monotonic()
        with self._lock:
            cached = self._liked_uploads_members_cache
        if cached and not refresh and now - cached[0] < self.LIKED_UPLOADS_TTL:
            return dict(cached[1])
        try:
            with self._request_context(client):
                value = client.get_playlist(playlist_id, limit=None)
        except Exception as exc:
            if mix_speed_dial.is_auth_failure(exc):
                raise
            if self._playlist_gone(exc):
                self._log("YouTube Music Liked Uploads playlist is gone; a new one is made on the next upload liked")
                self._keep_liked_uploads_playlist_id("")
                return {}
            raise
        members: Dict[str, str] = {}
        for track in (value.get("tracks") if isinstance(value, dict) else None) or []:
            if isinstance(track, dict) and track.get("videoId"):
                members[str(track["videoId"])] = str(track.get("setVideoId") or "")
        with self._lock:
            self._liked_uploads_members_cache = (time.monotonic(), dict(members))
        return members

    def upload_like_status(self, video_id: Any) -> Dict[str, Any]:
        """Whether an upload is in the "Liked Uploads" playlist: {"videoId", "liked": True | False | None}."""
        vid = self._watch_id(video_id)
        if not vid or not self._has_auth():
            return {"videoId": vid, "liked": None}
        self._remember_upload(vid)
        if not self.liked_uploads_playlist_id():
            return {"videoId": vid, "liked": False}
        try:
            members = self._liked_uploads_members(self._independent_client_for_request(True))
        except Exception as exc:
            if mix_speed_dial.is_auth_failure(exc):
                self._note_auth(False, "Liked Uploads refused the sign-in")
            self._log(f"YouTube Music Liked Uploads unavailable ({type(exc).__name__})")
            return {"videoId": vid, "liked": None}
        return {"videoId": vid, "liked": vid in members}

    def like_upload(self, video_id: Any, liked: Any) -> Dict[str, Any]:
        """Add an upload to the "Liked Uploads" playlist (liked True) or take it out (False); never rate_song.
        The playlist is created with the first upload liked. {"videoId", "liked"}."""
        vid = self._watch_id(video_id)
        if not vid:
            raise RuntimeError("Invalid YouTube Music item")
        if not self._has_auth():
            raise RuntimeError(self.SIGN_IN_EXPIRED)
        wanted = bool(liked)
        self._remember_upload(vid)
        client = self._client_for_request(True)
        try:
            with self._liked_uploads_lock:
                members = self._liked_uploads_members(client)
                playlist_id = self.liked_uploads_playlist_id()
                if wanted and vid not in members:
                    if not playlist_id:
                        with self._request_context(client):
                            created = client.create_playlist(self.LIKED_UPLOADS_TITLE, self.LIKED_UPLOADS_DESCRIPTION,
                                                             "PRIVATE", video_ids=[vid])
                        created_id = self._watch_id(created) if isinstance(created, str) else ""
                        if not created_id:
                            raise RuntimeError("YouTube Music did not create the Liked Uploads playlist")
                        self._keep_liked_uploads_playlist_id(created_id)
                        members = {vid: ""}
                    else:
                        with self._request_context(client):
                            answer = client.add_playlist_items(playlist_id, [vid])
                        if not (isinstance(answer, dict) and "SUCCEEDED" in str(answer.get("status") or "")):
                            raise RuntimeError("YouTube Music did not add the upload to Liked Uploads")
                        set_video_id = ""
                        for result in answer.get("playlistEditResults") or []:
                            if isinstance(result, dict) and str(result.get("videoId") or "") == vid:
                                set_video_id = str(result.get("setVideoId") or "")
                        members[vid] = set_video_id
                elif not wanted and vid in members:
                    set_video_id = members.get(vid) or ""
                    if not set_video_id:
                        set_video_id = self._liked_uploads_members(client, refresh=True).get(vid, "")
                    if set_video_id:
                        with self._request_context(client):
                            client.remove_playlist_items(playlist_id, [{"videoId": vid, "setVideoId": set_video_id}])
                    members.pop(vid, None)
                with self._lock:
                    self._liked_uploads_members_cache = (time.monotonic(), dict(members))
        except Exception as exc:
            if mix_speed_dial.is_auth_failure(exc):
                self._note_auth(False, "Liked Uploads refused the sign-in")
                raise RuntimeError(self.SIGN_IN_EXPIRED) from None
            self._log(f"YouTube Music Liked Uploads change failed ({type(exc).__name__})")
            raise RuntimeError("YouTube Music could not change Liked Uploads") from None
        # Liked Music shows the liked uploads too: its cached list is stale.
        for key in ("detail:playlist:LM", "detail:playlist:VLLM"):
            self._forget_cached(key)
        return {"videoId": vid, "liked": wanted}

    def _liked_upload_tracks(self, client: Any) -> List[Dict[str, Any]]:
        """The "Liked Uploads" playlist's songs, for Liked Music ([] when there is none or it cannot be read)."""
        playlist_id = self.liked_uploads_playlist_id()
        if not playlist_id:
            return []
        try:
            with self._request_context(client):
                value = client.get_playlist(playlist_id, limit=None)
        except Exception as exc:
            if self._playlist_gone(exc):
                self._keep_liked_uploads_playlist_id("")
            self._log(f"YouTube Music Liked Uploads unavailable for Liked Music ({type(exc).__name__})")
            return []
        raw = value.get("tracks") if isinstance(value, dict) else []
        members = {str(track.get("videoId")): str(track.get("setVideoId") or "") for track in raw or []
                   if isinstance(track, dict) and track.get("videoId")}
        with self._lock:
            self._liked_uploads_members_cache = (time.monotonic(), members)
        return self._normalize_many(raw, "track", upload=True)

    # ---- Pictures the page could not load (Core 3.4.23 review) ----

    IMAGE_HOST_SUFFIXES = ("googleusercontent.com", "ggpht.com", "ytimg.com")
    IMAGE_MAX_BYTES = 3 * 1024 * 1024

    @classmethod
    def image_url_allowed(cls, url: Any) -> bool:
        """Only https pictures on YouTube's picture hosts, with no user info or port."""
        import urllib.parse

        text = str(url or "").strip()
        if text.startswith("//"):
            text = "https:" + text
        try:
            parsed = urllib.parse.urlsplit(text)
        except Exception:
            return False
        host = (parsed.hostname or "").lower()
        if parsed.scheme != "https" or not host or parsed.username or parsed.password or parsed.port:
            return False
        return any(host == suffix or host.endswith("." + suffix) for suffix in cls.IMAGE_HOST_SUFFIXES)

    def fetch_image(self, url: Any) -> str:
        """A picture as a data URL, fetched here because the page could not load it (podcast show art). No cookies
        or sign-in are sent; only YouTube's picture hosts, at most 3 MB, image types only. "" when it cannot be had."""
        text = str(url or "").strip()
        if text.startswith("//"):
            text = "https:" + text
        if not self.image_url_allowed(text):
            return ""
        with self._lock:
            cached = self._image_cache.get(text)
        if cached is not None:
            return cached
        import base64

        result = ""
        try:
            request = urllib.request.Request(text, headers={"User-Agent": "Mozilla/5.0", "Accept": "image/*"})
            with urllib.request.urlopen(request, timeout=8) as response:
                final = str(getattr(response, "geturl", lambda: text)() or text)
                content_type = str(response.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                if self.image_url_allowed(final) and content_type.startswith("image/") and "svg" not in content_type:
                    data = response.read(self.IMAGE_MAX_BYTES + 1)
                    if 0 < len(data) <= self.IMAGE_MAX_BYTES:
                        result = f"data:{content_type};base64,{base64.b64encode(data).decode('ascii')}"
        except Exception as exc:
            self._log(f"YouTube Music picture unavailable ({type(exc).__name__})")
        with self._lock:
            self._image_cache[text] = result
            while len(self._image_cache) > 120:
                self._image_cache.pop(next(iter(self._image_cache)))
        return result

    PODCAST_ART_EPISODES = 3

    def get_podcast_art(self, browse_id: Any) -> Dict[str, Any]:
        """A podcast show's pictures, for a library tile whose own pictures did not load: {"images": [...]} (each with
        "url" and maybe "fallback"), best first.

        Where ytmusicapi puts them (vendor/ytmusicapi/parsers/podcasts.py): the show page's header art is
        get_podcast()["thumbnails"] (parse_base_header), and every episode row carries its own
        get_podcast()["episodes"][i]["thumbnails"] (parse_episode: the episode's video frame on i.ytimg.com, the same
        pictures the Episodes list shows). A library show (parse_podcast) has only its grid "thumbnails", which for most
        shows did not load on the TV (tour 3.4.23, 70-plugin-mix-podcasts). So the header comes first and the newest
        episodes' frames after it, as further pictures to try. A show built on a YouTube playlist
        (MPSP + PL...) whose page cannot be read falls back to that playlist's own art and first tracks."""
        show = re.sub(r"[^A-Za-z0-9_-]", "", str(browse_id or ""))[:80]
        if show.startswith("VL"):
            show = show[2:]
        if not show.startswith("MPSP"):
            return {"images": []}

        def collect(images: List[Dict[str, Any]], seen: set, value: Any) -> None:
            for image in self._images(value if isinstance(value, dict) else {}):
                if image["url"] not in seen:
                    seen.add(image["url"])
                    images.append(image)

        def produce() -> Dict[str, Any]:
            client = self._independent_client_for_request()
            images: List[Dict[str, Any]] = []
            seen: set = set()
            try:
                with self._request_context(client):
                    value = client.get_podcast(show, limit=self.PODCAST_ART_EPISODES)
                value = value if isinstance(value, dict) else {}
                collect(images, seen, value)
                episodes = value.get("episodes") if isinstance(value.get("episodes"), list) else []
                for episode in episodes[: self.PODCAST_ART_EPISODES]:
                    collect(images, seen, episode)
            except Exception as exc:
                if mix_speed_dial.is_auth_failure(exc):
                    raise
                self._log(f"YouTube Music podcast page unavailable ({type(exc).__name__}: {mix_speed_dial.short_error(exc)})")
            playlist = show[4:]
            if not images and playlist.startswith("PL"):
                with self._request_context(client):
                    value = client.get_playlist(playlist, limit=self.PODCAST_ART_EPISODES)
                value = value if isinstance(value, dict) else {}
                collect(images, seen, value)
                tracks = value.get("tracks") if isinstance(value.get("tracks"), list) else []
                for track in tracks[: self.PODCAST_ART_EPISODES]:
                    collect(images, seen, track)
            if not images:
                # Not kept: an answer with no pictures would hold the tile on its placeholder for a day.
                raise LookupError("no pictures")
            return {"images": images}

        try:
            # v2: episode frames and the playlist fallback; a day-old v1 answer may hold no pictures at all.
            return self._cached(f"podcast-art2:{show}", 86400.0, produce)
        except Exception as exc:
            self._log(f"YouTube Music podcast picture unavailable ({type(exc).__name__}: {mix_speed_dial.short_error(exc)})")
            return {"images": []}

    ITEM_ART_TRACKS = 4

    def get_item_art(self, kind: Any, browse_id: Any) -> Dict[str, Any]:
        """Pictures for a Home tile whose own pictures did not load (Core 3.4.26 AM9: most "Listen
        again" and "Forgotten favourites" tiles stayed empty): {"images": [...]}, best first, from where YouTube Music
        keeps each kind's art:
          album    (MPRE...)            get_album()["thumbnails"]
          playlist (VL / PL / RD / LM)  get_playlist()["thumbnails"], then its first tracks' pictures; a mix get_playlist
                                        cannot read falls back to its watch playlist's tracks
          artist   (UC...)              get_artist()["thumbnails"]
          podcast  (MPSP...)            get_podcast_art
        Cached a day; an answer without pictures is not kept."""
        item_id = re.sub(r"[^A-Za-z0-9_-]", "", str(browse_id or ""))[:80]
        wanted = str(kind or "").lower()
        if item_id.startswith("MPSP"):
            return self.get_podcast_art(item_id)
        if item_id.startswith("MPRE") or wanted == "album" and not item_id.startswith(("VL", "PL", "RD", "OLAK")):
            wanted = "album"
        elif item_id.startswith("UC"):
            wanted = "artist"
        elif wanted not in {"album", "artist"}:
            wanted = "playlist"
        if not item_id or wanted == "album" and not item_id.startswith("MPRE"):
            return {"images": []}

        def collect(images: List[Dict[str, Any]], seen: set, value: Any) -> None:
            for image in self._images(value if isinstance(value, dict) else {}):
                if image["url"] not in seen:
                    seen.add(image["url"])
                    images.append(image)

        def produce() -> Dict[str, Any]:
            client = self._independent_client_for_request()
            images: List[Dict[str, Any]] = []
            seen: set = set()
            if wanted == "album":
                with self._request_context(client):
                    collect(images, seen, client.get_album(item_id))
            elif wanted == "artist":
                with self._request_context(client):
                    collect(images, seen, client.get_artist(item_id))
            else:
                playlist = item_id[2:] if item_id.startswith("VL") else item_id
                try:
                    with self._request_context(client):
                        value = client.get_playlist(playlist, limit=self.ITEM_ART_TRACKS)
                    value = value if isinstance(value, dict) else {}
                    collect(images, seen, value)
                    for track in (value.get("tracks") if isinstance(value.get("tracks"), list) else [])[: self.ITEM_ART_TRACKS]:
                        collect(images, seen, track)
                except Exception as exc:
                    if mix_speed_dial.is_auth_failure(exc):
                        raise
                    self._log(f"YouTube Music playlist page unavailable ({type(exc).__name__}: {mix_speed_dial.short_error(exc)})")
                if not images:
                    with self._request_context(client):
                        value = client.get_watch_playlist(playlistId=playlist, limit=self.ITEM_ART_TRACKS)
                    for track in ((value or {}).get("tracks") if isinstance(value, dict) else None) or []:
                        collect(images, seen, self._watch_track(track))
                        if len(images) >= self.ITEM_ART_TRACKS:
                            break
            if not images:
                raise LookupError("no pictures")
            return {"images": images}

        try:
            return self._cached(f"item-art1:{wanted}:{item_id}", 86400.0, produce)
        except Exception as exc:
            self._log(f"YouTube Music {wanted} picture unavailable ({type(exc).__name__}: {mix_speed_dial.short_error(exc)})")
            return {"images": []}

    # Core 3.4.27 (AV3): the episode feeds change by the hour. The library cache file kept them with no age limit, and
    # kept an empty answer too, so "New episodes" and "Episodes" stayed empty (or stale) for good once one request
    # failed. They are read from that file only while younger than FEED_CACHE_SECONDS and only when not empty.
    FEED_SECTIONS = ("new_episodes", "episodes")
    NEW_EPISODES_IDS = ("RDPN", "VLRDPN")
    FEED_CACHE_SECONDS = 1800.0
    # The renderers an episode list is drawn with: ytmusicapi reads RDPN as a shelf of multi-row items and SE as a
    # playlist shelf of responsive items; when YouTube Music draws either one the other way, its parser finds nothing
    # (or raises), so the raw page is walked for both kinds.
    EPISODE_RENDERERS = ("musicMultiRowListItemRenderer", "musicResponsiveListItemRenderer")

    def _library_cache_usable(self, section: str, cached: Dict[str, Any]) -> bool:
        if section not in self.FEED_SECTIONS:
            return True
        payload = cached.get("payload") if isinstance(cached.get("payload"), dict) else {}
        if not (isinstance(payload.get("items"), list) and payload.get("items")):
            return False
        try:
            age = time.time() - float(cached.get("updatedAt") or 0.0)
        except (TypeError, ValueError):
            return False
        return 0.0 <= age <= self.FEED_CACHE_SECONDS

    def _forget_cached(self, key: str) -> None:
        with self._lock:
            self._cache.pop(key, None)
        try:
            path = self._response_cache_path(key)
            if os.path.isfile(path):
                os.remove(path)
        except Exception as exc:
            self._log(f"YouTube Music response cache cleanup error: {exc}")

    def _episodes_from_page(self, response: Any) -> List[Dict[str, Any]]:
        """Every episode row on a raw browse page, whichever renderer draws it (ytmusicapi's own parsers)."""
        self._ensure_imports()
        from ytmusicapi.parsers.playlists import parse_playlist_items
        from ytmusicapi.parsers.podcasts import parse_episode

        found: List[Dict[str, Any]] = []
        seen: set[str] = set()

        def add(entry: Any) -> None:
            if not isinstance(entry, dict):
                return
            video_id = str(entry.get("videoId") or "").strip()
            if not video_id or video_id in seen:
                return
            seen.add(video_id)
            entry.setdefault("videoType", "MUSIC_VIDEO_TYPE_PODCAST_EPISODE")
            found.append(entry)

        def walk(node: Any, depth: int = 0) -> None:
            if depth > 40:
                return
            if isinstance(node, list):
                for child in node:
                    walk(child, depth + 1)
                return
            if not isinstance(node, dict):
                return
            for key, value in node.items():
                if key == "musicMultiRowListItemRenderer" and isinstance(value, dict):
                    try:
                        add(parse_episode(value))
                    except Exception:
                        pass
                    continue
                if key == "musicResponsiveListItemRenderer" and isinstance(value, dict):
                    try:
                        for entry in parse_playlist_items([{key: value}]) or []:
                            add(entry)
                    except Exception:
                        pass
                    continue
                walk(value, depth + 1)

        walk(response)
        return found

    def _episodes_page(self, client: Any, browse_id: str) -> List[Dict[str, Any]]:
        # Called inside get_library's request context (never nested: as_mobile swaps the client's context).
        response = client._send_request("browse", {"browseId": browse_id})
        return self._episodes_from_page(response)

    def _episode_feed(self, client: Any, label: str, browse_id: str, parsed: Callable[[], Any]) -> List[Dict[str, Any]]:
        """ytmusicapi's parse of an episode list, or the raw page walked when that raises or finds nothing; every
        failure is logged (never only swallowed). A refused sign-in still raises."""
        entries: List[Dict[str, Any]] = []
        try:
            value = parsed()
            entries = [entry for entry in (value if isinstance(value, list) else []) if isinstance(entry, dict) and entry.get("videoId")]
        except Exception as exc:
            if mix_speed_dial.is_auth_failure(exc):
                raise
            self._log(f"YouTube Music {label}: ytmusicapi could not read the list ({type(exc).__name__}: "
                      f"{mix_speed_dial.short_error(exc)}); reading the page directly")
        if entries:
            return entries
        try:
            entries = self._episodes_page(client, browse_id)
        except Exception as exc:
            if mix_speed_dial.is_auth_failure(exc):
                raise
            self._log(f"YouTube Music {label} unavailable ({type(exc).__name__}: {mix_speed_dial.short_error(exc)}); showing none")
            return []
        self._log(f"YouTube Music {label}: {len(entries)} from the page" if entries else f"YouTube Music {label}: YouTube Music returned none")
        return entries

    def _new_episodes_raw(self, client: Any) -> List[Dict[str, Any]]:
        def parsed() -> Any:
            value = client.get_episodes_playlist("RDPN")
            return value.get("episodes") if isinstance(value, dict) else []
        return self._episode_feed(client, "new episodes", "VLRDPN", parsed)

    def _saved_episodes_raw(self, client: Any, limit: Optional[int]) -> List[Dict[str, Any]]:
        # YouTube Music sometimes answers the SE playlist with a page that has no contents (seen logged out,
        # 2026-11-28); ytmusicapi then raises "Unable to find 'contents' ...".
        def parsed() -> Any:
            value = client.get_saved_episodes(limit=limit or 100)
            return value.get("tracks") if isinstance(value, dict) else []
        return self._episode_feed(client, "saved episodes", "VLSE", parsed)

    def get_library(self, section: str, max_items: int = 100) -> Dict[str, Any]:
        if not self._has_auth():
            return {"artists": {"items": []}} if section == "artists" else {"items": []}
        requested = int(max_items if max_items is not None else 100)
        load_all = requested <= 0
        limit: Optional[int] = None if load_all else max(1, min(requested or 100, 300))
        section = str(section or "tracks")

        def produce() -> Dict[str, Any]:
            with self._lock:
                library_cache_generation = self._cache_generation
                cached = self._read_library_cache().get(section)
            if isinstance(cached, dict) and isinstance(cached.get("payload"), dict) and self._library_cache_usable(section, cached):
                payload = cached.get("payload")
                if load_all and cached.get("complete"):
                    return payload
                if not load_all:
                    source = payload.get("artists") if section == "artists" else payload
                    if isinstance(source, dict) and isinstance(source.get("items"), list):
                        container = dict(source)
                        all_items = source["items"]
                        container["items"] = all_items[:int(limit or 100)]
                        container["limit"] = len(container["items"])
                        container["total"] = max(len(all_items), int(source.get("total") or 0))
                        container["next"] = "cached" if len(container["items"]) < container["total"] else None
                        if section == "artists":
                            result = dict(payload)
                            result["artists"] = container
                            return result
                        return container
            client = self._client_for_request(True)
            with self._request_context(client):
                if section == "tracks":
                    raw = client.get_library_songs(limit=limit)
                    forced = "track"
                elif section == "albums":
                    raw = client.get_library_albums(limit=limit)
                    forced = "album"
                elif section == "artists":
                    raw = client.get_library_artists(limit=limit)
                    forced = "artist"
                elif section == "playlists":
                    raw = client.get_library_playlists(limit=limit)
                    forced = "playlist"
                elif section == "podcasts":
                    raw = client.get_library_podcasts(limit=limit)
                    forced = "podcast"
                elif section == "uploaded_tracks":
                    # Core 3.4.25 (AI1): the account's uploads (songs, albums, artists), signed in only.
                    raw = client.get_library_upload_songs(limit=limit)
                    forced = "track"
                elif section == "uploaded_albums":
                    raw = client.get_library_upload_albums(limit=limit)
                    forced = "album"
                elif section == "uploaded_artists":
                    raw = client.get_library_upload_artists(limit=limit)
                    forced = "artist"
                elif section == "new_episodes":
                    # "New episodes" from the podcasts the account follows (YouTube Music's RDPN list).
                    raw = self._new_episodes_raw(client)
                    forced = "episode"
                elif section == "episodes":
                    # Core 3.4.27 (AV3): "Episodes" is the saved ones ("Episodes for Later", the SE playlist)
                    # and then the followed shows' new episodes (RDPN), so it is not empty for an account that
                    # never saves an episode.
                    saved = self._saved_episodes_raw(client, limit)
                    seen = {str(entry.get("videoId") or "") for entry in saved if isinstance(entry, dict)}
                    raw = list(saved) + [entry for entry in self._new_episodes_raw(client)
                                         if isinstance(entry, dict) and str(entry.get("videoId") or "") not in seen]
                    if limit:
                        raw = raw[:limit]
                    forced = "episode"
                else:
                    raw = []
                    forced = "track"
            items = self._normalize_many(raw, forced, upload=section in self.UPLOAD_SECTIONS)
            payload = {"artists": {"items": items}} if section == "artists" else {"items": items}
            if items or section not in self.FEED_SECTIONS:
                # Core 3.4.27 (AV3): an empty episode feed is never kept, so one failed or empty answer does not
                # stand in for the feed from then on.
                self._write_library_cache(section, payload, load_all, library_cache_generation)
            return payload

        cache_key = f"library:{section}:{'all' if load_all else limit}"
        try:
            result = self._without_unavailable(self._cached(cache_key, 360.0, produce))
            if section in self.FEED_SECTIONS and not (result.get("items") if isinstance(result, dict) else None):
                self._forget_cached(cache_key)
            if section == "uploaded_tracks":
                self._remember_uploads_in(result)
            return result
        except Exception as exc:
            if mix_speed_dial.is_auth_failure(exc):
                self._note_auth(False, "library refused the sign-in")
                raise RuntimeError(self.SIGN_IN_EXPIRED) from None
            raise

    def get_detail(self, kind: str, item_id: str) -> Dict[str, Any]:
        kind = str(kind or "").lower()
        item_id = str(item_id or "").strip()
        if kind not in {"album", "playlist", "artist"} or not item_id:
            raise RuntimeError("Invalid YouTube Music item")
        client = self._client_for_request()

        def backfill_cover(tracks: List[Dict[str, Any]], cover_images: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            # Album and playlist tracks usually carry no per-track thumbnail;
            # they share the album/playlist art. Without this the fullscreen and
            # top-bar cover for the playing track fell back to a low-resolution
            # lookup. Give every track the high-resolution parent artwork.
            if not cover_images:
                return tracks
            for track in tracks:
                if not track.get("images"):
                    track["images"] = list(cover_images)
                album = track.get("album") if isinstance(track.get("album"), dict) else None
                if isinstance(album, dict) and not album.get("images"):
                    album["images"] = list(cover_images)
            return tracks

        if kind == "playlist" and item_id in self.NEW_EPISODES_IDS:
            # Core 3.4.27 (AV3): the "New Episodes" auto playlist is not a playlist page (get_playlist cannot read
            # it): the followed shows' new episodes, read like Library's list.
            episodes = self.get_library("new_episodes", 60)
            tracks = episodes.get("items") if isinstance(episodes, dict) and isinstance(episodes.get("items"), list) else []
            cover = (tracks[0].get("images") if tracks and isinstance(tracks[0], dict) else None) or []
            item = {"id": "RDPN", "uri": "ytmusic:playlist:RDPN", "type": "playlist", "name": "New Episodes", "isPodcast": True,
                    "description": "", "artists": [], "images": list(cover), "release_date": "", "owner": {"display_name": ""}}
            return {"kind": kind, "item": item, "tracks": tracks, "albums": [], "unavailableCount": 0}

        def produce() -> Dict[str, Any]:
            if item_id.startswith(self.UPLOAD_PREFIX):
                return self._upload_detail(item_id, backfill_cover)
            if kind == "album":
                with self._request_context(client):
                    value = client.get_album(item_id)
                item = self.normalize_item({**value, "browseId": item_id, "resultType": "album"})
                if isinstance(item, dict) and isinstance(value, dict) and value.get("audioPlaylistId"):
                    # The album's own watch playlist: its radio continues after the last track.
                    item["playlistId"] = str(value.get("audioPlaylistId") or "")
                cover = item.get("images") if isinstance(item, dict) else []
                tracks = backfill_cover(self._normalize_many(value.get("tracks") if isinstance(value, dict) else [], "track"), cover or [])
                return {"kind": kind, "item": item, "tracks": tracks, "albums": [], "unavailableCount": self._greyed_count(value.get("tracks") if isinstance(value, dict) else [])}
            if kind == "playlist":
                stripped = item_id[2:] if item_id.startswith("VL") else item_id
                is_podcast = stripped.startswith("MPSP") or item_id.startswith("MPSP")
                if not is_podcast:
                    try:
                        with self._request_context(client):
                            value = client.get_playlist(item_id, limit=200)
                        item = self.normalize_item({**value, "playlistId": item_id, "resultType": "playlist"})
                        cover = item.get("images") if isinstance(item, dict) else []
                        tracks = backfill_cover(self._normalize_many(value.get("tracks") if isinstance(value, dict) else [], "track"), cover or [])
                        if stripped == "LM" and self._has_auth():
                            # Core 3.4.25 (AI5): Liked Music holds the liked uploads too, so every like plays from one place.
                            seen = {str(track.get("videoId") or "") for track in tracks}
                            tracks.extend(track for track in self._liked_upload_tracks(client)
                                          if str(track.get("videoId") or "") not in seen)
                        return {"kind": kind, "item": item, "tracks": tracks, "albums": [], "unavailableCount": self._greyed_count(value.get("tracks") if isinstance(value, dict) else [])}
                    except Exception as exc:
                        # Podcast shows are returned by the playlist endpoint but use a
                        # different renderer that get_playlist cannot parse; retry as a
                        # podcast before giving up.
                        self._log(f"YouTube Music playlist {item_id} not a standard playlist, trying podcast: {exc}")
                        is_podcast = True
                if is_podcast:
                    with self._request_context(client):
                        value = client.get_podcast(stripped, limit=200)
                    item = self.normalize_item({**value, "playlistId": item_id, "resultType": "playlist"})
                    cover = item.get("images") if isinstance(item, dict) else []
                    episodes = value.get("episodes") if isinstance(value, dict) else []
                    tracks = backfill_cover(self._normalize_many(episodes, "track"), cover or [])
                    podcast_title = str(value.get("title") or "") if isinstance(value, dict) else ""
                    for episode in tracks:
                        episode["isPodcast"] = True
                        album = episode.get("album") if isinstance(episode.get("album"), dict) else {}
                        if podcast_title and not album.get("name"):
                            episode.setdefault("album", {})["name"] = podcast_title
                    return {"kind": kind, "item": item, "tracks": tracks, "albums": []}
            with self._request_context(client):
                value = client.get_artist(item_id)
            item = self.normalize_item({**value, "browseId": item_id, "resultType": "artist"})
            tracks = self._normalize_many(value.get("songs", {}).get("results", []) if isinstance(value.get("songs"), dict) else [], "track")
            album_values = value.get("albums", {}).get("results", []) if isinstance(value.get("albums"), dict) else []
            single_values = value.get("singles", {}).get("results", []) if isinstance(value.get("singles"), dict) else []
            albums = self._normalize_many([*album_values, *single_values], "album")
            return {
                "kind": kind,
                "item": item,
                "tracks": tracks,
                "albums": albums,
                "backgroundImage": (self._images(value) or [{"url": ""}])[-1]["url"],
                "backgroundFallbackImage": (self._images(value) or [{"url": ""}])[-1]["url"],
            }

        result = self._without_unavailable(self._cached(f"detail:{kind}:{item_id}", 600.0, produce))
        self._remember_uploads_in(result if isinstance(result, dict) else {})
        return result

    def _upload_detail(self, item_id: str, backfill_cover: Callable[[List[Dict[str, Any]], List[Dict[str, Any]]], List[Dict[str, Any]]]) -> Dict[str, Any]:
        """Core 3.4.25 (AI2): an upload album (get_library_upload_album) or upload artist (get_library_upload_artist) page.
        Its tracks play in the page's order with nothing after them (no radio exists for an upload)."""
        if not self._has_auth():
            raise RuntimeError(self.SIGN_IN_EXPIRED)
        client = self._client_for_request(True)
        if item_id.startswith(self.UPLOAD_ALBUM_PREFIX):
            with self._request_context(client):
                value = client.get_library_upload_album(item_id)
            value = value if isinstance(value, dict) else {}
            item = self.normalize_item({**value, "browseId": item_id, "resultType": "album"}, upload=True) or {
                "id": item_id, "uri": f"ytmusic:album:{item_id}", "type": "album", "name": "", "artists": [], "images": [], "isUpload": True}
            item.pop("playlistId", None)
            tracks = self._normalize_many(value.get("tracks"), "track", upload=True)
            for track in tracks:
                # Album pages list the songs without their artist or album; they are the album's.
                if not track.get("artists") and item.get("artists"):
                    track["artists"] = [dict(artist) for artist in item["artists"]]
                album = track.get("album") if isinstance(track.get("album"), dict) else {}
                if not album.get("id"):
                    album["id"] = item_id
                if not album.get("name"):
                    album["name"] = str(item.get("name") or "")
                track["album"] = album
            tracks = backfill_cover(tracks, item.get("images") or [])
            return {"kind": "album", "item": item, "tracks": tracks, "albums": [], "isUpload": True}
        if item_id.startswith(self.UPLOAD_ARTIST_PREFIX):
            with self._request_context(client):
                value = client.get_library_upload_artist(item_id, limit=None)
            raw = value if isinstance(value, list) else []
            tracks = self._normalize_many(raw, "track", upload=True)
            name = ""
            for track in tracks:
                for artist in track.get("artists") or []:
                    if artist.get("id") == item_id and artist.get("name"):
                        name = str(artist["name"])
                        break
                if name:
                    break
            if not name and tracks and tracks[0].get("artists"):
                name = str(tracks[0]["artists"][0].get("name") or "")
            pictures = next((track.get("images") for track in tracks if track.get("images")), [])
            item = {"id": item_id, "uri": f"ytmusic:artist:{item_id}", "type": "artist", "name": name, "description": "",
                    "artists": [], "images": list(pictures or []), "release_date": "", "owner": {"display_name": ""}, "isUpload": True}
            albums: List[Dict[str, Any]] = []
            seen_albums: set = set()
            for track in tracks:
                album = track.get("album") if isinstance(track.get("album"), dict) else {}
                album_id = str(album.get("id") or "")
                if not album_id.startswith(self.UPLOAD_ALBUM_PREFIX) or album_id in seen_albums:
                    continue
                seen_albums.add(album_id)
                albums.append({"id": album_id, "uri": f"ytmusic:album:{album_id}", "type": "album", "name": str(album.get("name") or ""),
                               "artists": [{"name": name, "id": item_id}] if name else [], "images": list(track.get("images") or []),
                               "release_date": "", "description": "", "owner": {"display_name": ""}, "isUpload": True})
            background = (pictures or [{"url": ""}])[-1].get("url", "") if pictures else ""
            return {"kind": "artist", "item": item, "tracks": tracks, "albums": albums, "isUpload": True,
                    "backgroundImage": background, "backgroundFallbackImage": background}
        raise RuntimeError("Invalid YouTube Music item")

    def _cookie_header(self) -> str:
        auth = self.settings.get("auth") if isinstance(self.settings.get("auth"), dict) else {}
        for key in ("Cookie", "cookie"):
            if str(auth.get(key) or "").strip():
                return str(auth.get(key) or "").strip()
        return ""

    @staticmethod
    def _best_stream_thumbnail(info: Dict[str, Any]) -> str:
        """Pick the sharpest square cover from yt-dlp's thumbnail list.

        YouTube Music search thumbnails are tiny (60 px) and upscaling them for
        the fullscreen cover looks pixelated. yt-dlp exposes the full-resolution
        square album art, which is preferred here for the playing track.
        """
        thumbnails = info.get("thumbnails") if isinstance(info.get("thumbnails"), list) else []
        best_url = ""
        best_score = -1.0
        for thumb in thumbnails:
            if not isinstance(thumb, dict):
                continue
            url = str(thumb.get("url") or "").strip()
            if not url.startswith("http"):
                continue
            try:
                width = float(thumb.get("width") or 0)
                height = float(thumb.get("height") or 0)
            except Exception:
                width = height = 0.0
            area = width * height
            # Strongly prefer square art (album covers) over 16:9 video frames.
            squareness = 1.0 if width > 0 and height > 0 and abs(width - height) <= max(width, height) * 0.06 else 0.35
            score = area * squareness
            if score > best_score:
                best_score = score
                best_url = url
        if not best_url:
            best_url = str(info.get("thumbnail") or "").strip()
        # Google-hosted square art can be requested at a crisp higher resolution.
        if any(host in best_url.lower() for host in ("googleusercontent.com", "ggpht.com", "ytimg.com")):
            best_url = re.sub(r"=w\d+-h\d+(?:-[a-z0-9-]+)?", "=w1200-h1200-l90-rj", best_url, count=1)
            best_url = re.sub(r"=s\d+", "=s1200", best_url, count=1)
        return best_url

    @staticmethod
    def _song_thumbnail(song: Dict[str, Any]) -> str:
        details = song.get("videoDetails") if isinstance(song.get("videoDetails"), dict) else {}
        thumbnail = details.get("thumbnail") if isinstance(details.get("thumbnail"), dict) else {}
        values = thumbnail.get("thumbnails") if isinstance(thumbnail.get("thumbnails"), list) else []
        best = ""
        best_area = -1
        for value in values:
            if not isinstance(value, dict):
                continue
            url = str(value.get("url") or "").strip()
            if not url.startswith("http"):
                continue
            try:
                area = int(value.get("width") or 0) * int(value.get("height") or 0)
            except Exception:
                area = 0
            if area >= best_area:
                best_area = area
                best = url
        if any(host in best.lower() for host in ("googleusercontent.com", "ggpht.com", "ytimg.com")):
            best = re.sub(r"=w\d+-h\d+(?:-[a-z0-9-]+)?", "=w1200-h1200-l90-rj", best, count=1)
            best = re.sub(r"=s\d+", "=s1200", best, count=1)
        return best

    def _resolve_stream_from_song_api(
        self,
        clean_id: str,
        quality: str,
        request_headers: Dict[str, str],
        now: float,
        authenticated: Optional[bool] = None,
    ) -> Dict[str, Any]:
        """Resolve a playable URL through YouTube Music's player response.

        This is much faster than starting yt-dlp for every selection and avoids
        the visible metadata/audio gap. Some videos expose only ciphered formats;
        those are intentionally rejected so the yt-dlp fallback can decipher them.
        """
        client = self._client_for_request(authenticated)
        with self._request_context(client):
            song = client.get_song(clean_id)
        if not isinstance(song, dict):
            raise RuntimeError("empty player response")
        playability = song.get("playabilityStatus") if isinstance(song.get("playabilityStatus"), dict) else {}
        status = str(playability.get("status") or "").upper()
        if status and status != "OK":
            reason = str(playability.get("reason") or status)
            raise RuntimeError(reason)

        streaming = song.get("streamingData") if isinstance(song.get("streamingData"), dict) else {}
        raw_formats: List[Dict[str, Any]] = []
        for key in ("adaptiveFormats", "formats"):
            values = streaming.get(key)
            if isinstance(values, list):
                raw_formats.extend(value for value in values if isinstance(value, dict))

        candidates: List[Dict[str, Any]] = []
        for value in raw_formats:
            url = str(value.get("url") or "").strip()
            mime = str(value.get("mimeType") or "").lower()
            if not url.startswith("http") or not mime.startswith("audio/"):
                continue
            if value.get("drmFamilies") or value.get("drmTrackType"):
                continue
            try:
                bitrate = int(value.get("averageBitrate") or value.get("bitrate") or 0)
            except Exception:
                bitrate = 0
            candidate = dict(value)
            candidate["_bitrate"] = bitrate
            candidates.append(candidate)
        if not candidates:
            raise RuntimeError("player response contained no direct audio URL")

        candidates.sort(key=lambda value: int(value.get("_bitrate") or 0))
        if quality == "low":
            eligible = [value for value in candidates if int(value.get("_bitrate") or 0) <= 112000]
            selected = eligible[-1] if eligible else candidates[0]
        elif quality == "medium":
            eligible = [value for value in candidates if int(value.get("_bitrate") or 0) <= 192000]
            selected = eligible[-1] if eligible else candidates[min(len(candidates) - 1, len(candidates) // 2)]
        else:
            selected = candidates[-1]

        details = song.get("videoDetails") if isinstance(song.get("videoDetails"), dict) else {}
        microformat = song.get("microformat") if isinstance(song.get("microformat"), dict) else {}
        player_microformat = microformat.get("playerMicroformatRenderer") if isinstance(microformat.get("playerMicroformatRenderer"), dict) else {}
        try:
            duration_ms = int(selected.get("approxDurationMs") or 0)
        except Exception:
            duration_ms = 0
        if duration_ms <= 0:
            try:
                duration_ms = int(float(details.get("lengthSeconds") or 0) * 1000)
            except Exception:
                duration_ms = 0
        try:
            expires_seconds = int(streaming.get("expiresInSeconds") or 14400)
        except Exception:
            expires_seconds = 14400
        expires_seconds = max(300, min(expires_seconds, 21600))
        mime_type = str(selected.get("mimeType") or "audio/mp4").split(";", 1)[0].strip()
        return {
            "url": str(selected.get("url") or ""),
            "headers": {
                **request_headers,
                "Referer": "https://music.youtube.com/",
                "Origin": "https://music.youtube.com",
            },
            "contentType": mime_type or "audio/mp4",
            "expiresAt": now + expires_seconds,
            "durationMs": duration_ms,
            "title": str(details.get("title") or ""),
            "artist": str(details.get("author") or ""),
            "album": str(player_microformat.get("album") or ""),
            "thumbnail": self._song_thumbnail(song),
            "resolver": "ytmusic-player",
        }

    # Permanent refusals are kept for weeks; anything else (network trouble,
    # rate limits) only long enough to stop the duplicate lookups.
    _UNAVAILABLE_PERMANENT = (
        "private video", "video unavailable", "this video is not available", "has been removed",
        "no longer available", "account associated with this video has been terminated",
        "copyright", "not available in your country", "not made this video available",
    )
    _UNAVAILABLE_AGE = ("confirm your age", "age-restricted", "inappropriate for some users")

    def _load_unavailable(self) -> Dict[str, Dict[str, Any]]:
        try:
            with open(self.unavailable_path, "r", encoding="utf-8") as handle:
                value = json.load(handle)
            now = time.time()
            return {
                str(key): entry for key, entry in (value.items() if isinstance(value, dict) else [])
                if isinstance(entry, dict) and float(entry.get("until") or 0) > now
            }
        except FileNotFoundError:
            return {}
        except Exception as exc:
            self._log(f"YouTube Music unavailable-track list unreadable: {exc}")
            return {}

    def _save_unavailable(self) -> None:
        try:
            os.makedirs(self.settings_dir, exist_ok=True)
            now = time.time()
            with self._lock:
                keep = {key: entry for key, entry in self._unavailable.items() if float(entry.get("until") or 0) > now and entry.get("permanent")}
            temporary = self.unavailable_path + ".tmp"
            with open(temporary, "w", encoding="utf-8") as handle:
                json.dump(keep, handle)
            os.replace(temporary, self.unavailable_path)
        except Exception as exc:
            self._log(f"YouTube Music unavailable-track list not saved: {exc}")

    def _unavailable_reason(self, video_id: str) -> str:
        with self._lock:
            entry = self._unavailable.get(video_id)
            if not entry:
                return ""
            if float(entry.get("until") or 0) <= time.time():
                self._unavailable.pop(video_id, None)
                return ""
            return str(entry.get("reason") or "unavailable")

    def _remember_unavailable(self, video_id: str, error: Exception) -> None:
        message = str(error or "")
        lowered = message.lower()
        if any(marker in lowered for marker in self._UNAVAILABLE_PERMANENT):
            ttl, permanent = 30 * 86400.0, True
        elif any(marker in lowered for marker in self._UNAVAILABLE_AGE):
            ttl, permanent = 7 * 86400.0, True
        else:
            ttl, permanent = 20.0, False
        reason = message.split("ERROR: ", 1)[-1].split(". Use --cookies", 1)[0].strip()[:240] or "unavailable"
        with self._lock:
            self._unavailable[video_id] = {"reason": reason, "until": time.time() + ttl, "permanent": permanent}
        if permanent:
            self._save_unavailable()

    @staticmethod
    def _greyed_count(raw_tracks: Any) -> int:
        """Tracks YouTube lists but greys out (private, removed or blocked)."""
        if not isinstance(raw_tracks, list):
            return 0
        return sum(1 for entry in raw_tracks if isinstance(entry, dict) and entry.get("isAvailable") is False)

    def _without_unavailable(self, value: Any) -> Any:
        """Copy of a list/detail/search payload without tracks YouTube refused."""
        if isinstance(value, list):
            result = []
            for entry in value:
                if isinstance(entry, dict) and str(entry.get("type") or "") == "track":
                    track_id = str(entry.get("videoId") or entry.get("id") or "")
                    if track_id and self._unavailable_reason(track_id):
                        continue
                result.append(self._without_unavailable(entry))
            return result
        if isinstance(value, dict):
            copied = {key: self._without_unavailable(entry) for key, entry in value.items()}
            items = copied.get("items")
            original = value.get("items")
            if isinstance(items, list) and isinstance(original, list) and isinstance(copied.get("total"), int):
                copied["total"] = max(0, copied["total"] - (len(original) - len(items)))
            tracks = copied.get("tracks")
            original_tracks = value.get("tracks")
            if "unavailableCount" in value and isinstance(tracks, list) and isinstance(original_tracks, list):
                # Tracks that failed to play earlier are hidden too; count them
                # so the page can say why the playlist looks shorter.
                copied["unavailableCount"] = int(value.get("unavailableCount") or 0) + (len(original_tracks) - len(tracks))
            return copied
        return value

    def invalidate_stream(self, video_id: str) -> int:
        clean_id = re.sub(r"[^A-Za-z0-9_-]", "", str(video_id or ""))[:32]
        if not clean_id:
            return 0
        removed = 0
        with self._lock:
            for key in [value for value in self._stream_cache if value.startswith(f"{clean_id}:")]:
                self._stream_cache.pop(key, None)
                removed += 1
        return removed

    def resolve_stream(self, video_id: str, upload: bool = False) -> Dict[str, Any]:
        """Resolve once per track/quality, sharing in-flight work with prefetch.

        Focus prefetch and an immediate Play press used to occupy both YouTube
        Music worker threads with the same yt-dlp request. The second caller now
        waits for the first result and reuses it, which removes a common source
        of the visible one-to-two-second handoff delay.
        """
        clean_id = re.sub(r"[^A-Za-z0-9_-]", "", str(video_id or ""))[:32]
        if not clean_id:
            raise RuntimeError("Invalid YouTube Music track")
        if upload:
            self._remember_upload(clean_id)
        refused = self._unavailable_reason(clean_id)
        if refused:
            raise RuntimeError(f"YouTube Music did not return a playable audio stream ({refused})")
        quality = str(self.settings.get("audio_quality") or "high")
        cache_key = f"{clean_id}:{quality}"
        now = time.time()
        with self._lock:
            cached = self._stream_cache.get(cache_key)
            if cached and float(cached.get("expiresAt") or 0) > now + 180:
                return dict(cached)
            event = self._stream_inflight.get(cache_key)
            owner = event is None
            if owner:
                event = threading.Event()
                self._stream_inflight[cache_key] = event
        if not owner:
            assert event is not None
            # Playback must never sit behind a slow speculative prefetch. After
            # a short grace period the foreground request resolves independently.
            event.wait(6.0)
            with self._lock:
                cached = self._stream_cache.get(cache_key)
                if cached and float(cached.get("expiresAt") or 0) > time.time() + 60:
                    return dict(cached)
            refused = self._unavailable_reason(clean_id)
            if refused:
                raise RuntimeError(f"YouTube Music did not return a playable audio stream ({refused})")
            # The first attempt timed out (it did not fail). Retry once as the
            # new owner rather than returning a stale generic error to the player.
        try:
            return self._resolve_stream_uncached(clean_id)
        except Exception as exc:
            # An upload is private by nature: a refusal on one path ("Private video") is not remembered for weeks.
            if not self.is_upload(clean_id):
                self._remember_unavailable(clean_id, exc)
            raise
        finally:
            if owner:
                with self._lock:
                    completed = self._stream_inflight.pop(cache_key, None)
                if completed is not None:
                    completed.set()

    def _probe_direct_stream(self, stream: Dict[str, Any]) -> bool:
        url = str(stream.get("url") or "")
        if not url.startswith("http"):
            return False
        headers = {
            str(key): str(value)
            for key, value in (stream.get("headers") or {}).items()
            if str(key).lower() not in {"host", "content-length", "connection", "accept-encoding"}
        }
        headers["Range"] = "bytes=0-1"
        headers["Connection"] = "close"
        request = urllib.request.Request(url, headers=headers, method="GET")
        response = None
        try:
            response = urllib.request.urlopen(request, timeout=4.0)
            status = int(getattr(response, "status", 200) or 200)
            if status not in {200, 206}:
                return False
            response.read(2)
            return True
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError):
            return False
        finally:
            if response is not None:
                try:
                    response.close()
                except Exception:
                    pass

    def _resolve_stream_uncached(self, video_id: str) -> Dict[str, Any]:
        clean_id = re.sub(r"[^A-Za-z0-9_-]", "", str(video_id or ""))[:32]
        if not clean_id:
            raise RuntimeError("Invalid YouTube Music track")
        now = time.time()
        quality = str(self.settings.get("audio_quality") or "high")
        cache_key = f"{clean_id}:{quality}"
        with self._lock:
            cached = self._stream_cache.get(cache_key)
            if cached and float(cached.get("expiresAt") or 0) > now + 180:
                return dict(cached)

        self._ensure_imports()
        import yt_dlp

        # The local proxy forwards one progressive HTTP resource to the WebView
        # audio element, which cannot play HLS manifests. Restrict selection to
        # direct HTTP(S) formats so yt-dlp never hands back an .m3u8 playlist;
        # muxed itag 18 (mp4 with AAC audio) is the last progressive fallback.
        format_selector = {
            "low": "bestaudio[abr<=96][protocol^=http]/bestaudio[protocol^=http]/best[acodec!=none][protocol^=http]",
            "medium": "bestaudio[abr<=180][protocol^=http]/bestaudio[protocol^=http]/best[acodec!=none][protocol^=http]",
            "high": "bestaudio[protocol^=http]/best[acodec!=none][protocol^=http]",
        }[quality]
        headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
        cookie = self._cookie_header()
        if cookie:
            headers["Cookie"] = cookie

        # Core 3.4.25 (AI4): an upload is private to the account, so it is resolved through the signed-in paths only (the
        # player response with the account's sign-in, then yt-dlp with its cookies); the cookie-less client cannot
        # play it and would only cost a failed request first.
        is_upload = self.is_upload(clean_id)

        # Fast path: ytmusicapi already has the authenticated InnerTube context
        # and often returns a ready-to-play adaptive audio URL in one request.
        # This removes most of the 1–2 second delay when selecting a new track.
        try:
            direct = self._resolve_stream_from_song_api(clean_id, quality, headers, now, authenticated=True if is_upload else None)
            if str(direct.get("url") or "").startswith("http") and self._probe_direct_stream(direct):
                with self._lock:
                    if len(self._stream_cache) >= 80:
                        self._stream_cache.clear()
                    self._stream_cache[cache_key] = dict(direct)
                return direct
        except Exception as direct_exc:
            self._log(f"YouTube Music direct stream unavailable for {clean_id}: {direct_exc}")

        base_options = {
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
            "noplaylist": True,
            "format": format_selector,
            "http_headers": headers,
            "socket_timeout": 12,
            "retries": 1,
            "extractor_retries": 1,
            # Route yt-dlp's own output to the plugin's log (see YtDlpLogger): without a
            # logger it prints "ERROR: [youtube] ..." to stderr for every client that
            # falls through, even when the next client plays the song.
            "logger": YtDlpLogger(self._log),
        }
        # Pass the browser cookies to yt-dlp as a real Netscape cookie file (not
        # just an HTTP header). This is what clears the "Sign in to confirm you're
        # not a bot" challenge on protected videos.
        cookie_path = ""
        if cookie:
            try:
                cookie_handle = tempfile.NamedTemporaryFile(
                    mode="w",
                    encoding="utf-8",
                    prefix="nowplaying-ytm-cookies-",
                    suffix=".txt",
                    delete=False,
                )
                cookie_path = cookie_handle.name
                with cookie_handle:
                    cookie_handle.write("# Netscape HTTP Cookie File\n")
                    for part in cookie.split(";"):
                        if "=" not in part:
                            continue
                        name, value = part.strip().split("=", 1)
                        if name:
                            cookie_handle.write(f".youtube.com\tTRUE\t/\tTRUE\t2147483647\t{name}\t{value}\n")
            except Exception as cookie_exc:
                self._log(f"YouTube Music cookie file unavailable: {cookie_exc}")

        # Older builds forced yt-dlp clients that do not exist.
        # `android_music`/`ios_music`, which yields metadata but no playable
        # formats. Try only clients supported by the bundled yt-dlp version and
        # fall back from the Music URL to the normal watch URL when necessary.
        # Since 2026-08-17 YouTube answers 403 for every googlevideo URL issued
        # to the android_vr client, and ios/android need a GVS PO token for
        # direct HTTPS formats. Extraction still "succeeds" for those clients,
        # so the dead URL used to be cached and handed to the player. yt-dlp
        # 2026.08.19 replaced android_vr with the visionos client, which needs
        # neither a JS runtime nor a PO token; try it first without cookies.
        # The cookie-backed web clients remain a fallback: they only work when
        # a JS runtime (deno) is installed for yt-dlp's challenge solver.
        attempts: List[Tuple[str, List[str], bool]] = [
            (f"https://www.youtube.com/watch?v={clean_id}", ["visionos"], False),
            (f"https://music.youtube.com/watch?v={clean_id}", ["web_music", "web_embedded", "tv_downgraded", "web"], True),
        ]
        if is_upload:
            attempts = [attempt for attempt in attempts if attempt[2]]
        info: Dict[str, Any] = {}
        info_used_cookie = False
        errors: List[str] = []
        try:
            for source_url, player_clients, use_cookie in attempts:
                options = dict(base_options)
                options["extractor_args"] = {"youtube": {"player_client": player_clients}}
                if use_cookie and cookie_path:
                    options["cookiefile"] = cookie_path
                elif not use_cookie:
                    public_headers = dict(headers)
                    public_headers.pop("Cookie", None)
                    options["http_headers"] = public_headers
                try:
                    with yt_dlp.YoutubeDL(options) as downloader:
                        candidate = downloader.extract_info(source_url, download=False)
                    if isinstance(candidate, dict):
                        selected_url = str(candidate.get("url") or "")
                        if not selected_url.startswith("http"):
                            requested = candidate.get("requested_downloads")
                            if isinstance(requested, list):
                                for download in requested:
                                    if isinstance(download, dict) and str(download.get("url") or "").startswith("http"):
                                        selected_url = str(download.get("url"))
                                        candidate.update({key: value for key, value in download.items() if key not in candidate or not candidate.get(key)})
                                        candidate["url"] = selected_url
                                        break
                        if selected_url.startswith("http"):
                            # A resolved URL is not proof of a playable one: a
                            # client YouTube has locked out still returns URLs
                            # that 403 on the first byte. Probe before accepting
                            # so the next client gets a chance.
                            probe_headers = dict(candidate.get("http_headers") or {})
                            if use_cookie and cookie:
                                probe_headers["Cookie"] = cookie
                            if self._probe_direct_stream({"url": selected_url, "headers": probe_headers}):
                                info = candidate
                                info_used_cookie = bool(use_cookie and cookie)
                                break
                            errors.append(f"{','.join(player_clients)}: stream URL rejected by server")
                            self._log(f"YouTube Music stream probe failed ({','.join(player_clients)}) for {clean_id}")
                            continue
                    errors.append(f"{','.join(player_clients)}: no audio URL")
                except Exception as attempt_exc:
                    reason = plain_ytdlp_message(attempt_exc) or type(attempt_exc).__name__
                    errors.append(f"{','.join(player_clients)}: {reason}")
                    self._log(f"YouTube Music stream: {','.join(player_clients)} gave no stream for {clean_id} ({reason})")
        finally:
            if cookie_path:
                try:
                    os.remove(cookie_path)
                except OSError:
                    pass

        if not info or not str(info.get("url") or "").startswith("http"):
            detail = errors[-1] if errors else "no playable formats"
            raise RuntimeError(f"YouTube Music did not return a playable audio stream ({detail})")
        remote_headers = dict(info.get("http_headers") or {})
        if info_used_cookie:
            remote_headers["Cookie"] = cookie
        extension = str(info.get("ext") or "").lower()
        content_type = str(info.get("mime_type") or info.get("http_headers", {}).get("Content-Type") or "").strip()
        if not content_type:
            content_type = {
                "webm": "audio/webm",
                "m4a": "audio/mp4",
                "mp4": "audio/mp4",
                "opus": "audio/ogg",
            }.get(extension, "audio/mp4")
        result = {
            "url": str(info.get("url") or ""),
            "headers": remote_headers,
            "contentType": content_type,
            "expiresAt": now + 14400,
            "durationMs": int(float(info.get("duration") or 0) * 1000),
            "title": str(info.get("track") or info.get("title") or ""),
            "artist": str(info.get("artist") or info.get("uploader") or ""),
            "album": str(info.get("album") or ""),
            "thumbnail": self._best_stream_thumbnail(info),
            "resolver": "yt-dlp",
        }
        with self._lock:
            if len(self._stream_cache) >= 40:
                self._stream_cache.clear()
            self._stream_cache[cache_key] = dict(result)
        return result

    def stream_info(self, video_id: str) -> Dict[str, Any]:
        return self.resolve_stream(video_id)
