"""YouTube Music's "Speed dial": find the real shelf, else build the dial from the listening
history, and route a tile to playback.

Pure logic, no network: ytmusic_service.YouTubeMusicService.get_speed_dial sends the
requests and hands the raw answers here.

Where the dial comes from (1.1.3), in order:
  1. The home feed as the YouTube Music Android app asks for it (``browse`` of
     ``FEmusic_home`` with the ANDROID_MUSIC client, ytmusicapi's ``as_mobile``). The web
     client's home (WEB_REMIX) has no Speed dial shelf at all: whatever was picked from it
     was some other shelf. find_speed_dial accepts a shelf only by its identity, never by
     its position and never by a title alone (see speed_dial_signals).
  2. The listening history (ytmusicapi ``get_history``, newest first): history_items builds
     the dial from the most recent distinct albums, songs, episodes and often played artists.
  3. Neither: ytmusic_service keeps the last good dial. Quick picks, charts, "popular",
     seasonal or other generic shelves are never used, whatever happens.

Known shape of the Speed dial shelf (no live capture in this repository; see
tests/speed_dial_fixtures.py): a ``musicCarouselShelfRenderer`` (or a ``gridRenderer``)
with ``numItemsPerColumn`` "3", a ``musicCarouselShelfBasicHeaderRenderer`` with the title
"Speed dial" (the client asks for hl=en), the account avatar in ``thumbnail`` and the
account name in ``strapline``, and up to 27 ``musicTwoRowItemRenderer`` tiles. A tile's
menu offers "unpin" (``toggleMenuServiceItemRenderer`` icon ``KEEP_OFF``) or "pin"
(``KEEP``); ytmusicapi reads the same icons in parsers/songs.parse_song_menu_data as
``pinnedToListenAgain``. Only Speed dial (and the retired Listen again) tiles carry it.
Mochy-Music's innertube HomePage.kt recognises the shelf the same way (the title, or three
tiles per column of two-row tiles under a header thumbnail).

summarize_home describes a response's structure for the log (renderer types, header
features, item counts) and never carries a title, name, id, thumbnail or account detail.

Standard library only (re and typing are in Decky's frozen Python).
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

MTRIR = "musicTwoRowItemRenderer"
MRLIR = "musicResponsiveListItemRenderer"
CAROUSEL = "musicCarouselShelfRenderer"
GRID = "gridRenderer"

SOURCE_SPEED_DIAL = "speed_dial"
SOURCE_HISTORY = "history"
SOURCE_CACHED = "cached"
# What the frontend may be told. "cached" is the last good dial, kept when neither the
# Speed dial shelf nor the history gave anything this time.
SOURCES = (SOURCE_SPEED_DIAL, SOURCE_HISTORY, SOURCE_CACHED)
# Sources a last good dial may come from.
GOOD_SOURCES = (SOURCE_SPEED_DIAL, SOURCE_HISTORY)

# English shelf names (the client asks for hl=en). For the log they become these fixed
# keys, never the text itself. Only "speed dial" ever counts toward finding the shelf; the
# others are named so they can be refused.
TITLE_KEYS = {"speed dial": "speed_dial", "listen again": "listen_again", "quick picks": "quick_picks"}
# The full grid on YouTube Music: 3 rows of 9.
MAX_ITEMS = 27

SHUFFLE_PARAMS = {"wAEB8gECKAE%3D", "wAEB8gECKAE="}
RADIO_PARAMS = {"wAEB"}

ITEM_TYPES = ("song", "album", "playlist", "artist", "mix", "podcast", "episode")
# Types the frontend plays through its existing detail paths (album/playlist order,
# podcast resume); the others need a queue from the backend.
QUEUE_TYPES = ("song", "mix", "artist")


def _nav(value: Any, *path: Any) -> Any:
    for key in path:
        if isinstance(key, int):
            if not isinstance(value, list) or not -len(value) <= key < len(value):
                return None
            value = value[key]
        else:
            if not isinstance(value, dict):
                return None
            value = value.get(key)
        if value is None:
            return None
    return value


def _runs_text(value: Any) -> str:
    runs = _nav(value, "runs")
    if isinstance(runs, list):
        return "".join(str(run.get("text") or "") for run in runs if isinstance(run, dict)).strip()
    return str(_nav(value, "simpleText") or "").strip()


def _str(value: Any) -> str:
    return str(value or "").strip() if isinstance(value, (str, int)) else ""


def _thumbnails(renderer: Any) -> List[Dict[str, Any]]:
    value = _nav(renderer, "thumbnailRenderer", "musicThumbnailRenderer", "thumbnail", "thumbnails")
    if not isinstance(value, list):
        value = _nav(renderer, "thumbnail", "musicThumbnailRenderer", "thumbnail", "thumbnails")
    return [entry for entry in value if isinstance(entry, dict) and entry.get("url")] if isinstance(value, list) else []


def _menu_icons(renderer: Any) -> List[str]:
    icons: List[str] = []
    items = _nav(renderer, "menu", "menuRenderer", "items")
    for item in items if isinstance(items, list) else []:
        entry = _nav(item, "toggleMenuServiceItemRenderer") or _nav(item, "menuServiceItemRenderer")
        icon = _nav(entry, "defaultIcon", "iconType") or _nav(entry, "icon", "iconType")
        if isinstance(icon, str):
            icons.append(icon)
    return icons


def pin_state(renderer: Any) -> Optional[bool]:
    """True when pinned, False when it can be pinned, None when the tile has no pin entry."""
    icons = _menu_icons(renderer)
    if "KEEP_OFF" in icons:
        return True
    if "KEEP" in icons:
        return False
    return None


def _endpoint(value: Any) -> Dict[str, str]:
    """videoId / playlistId / params of a watch or watch-playlist endpoint."""
    watch = _nav(value, "watchEndpoint")
    if isinstance(watch, dict):
        return {
            "videoId": _str(watch.get("videoId")),
            "playlistId": _str(watch.get("playlistId")),
            "params": _str(watch.get("params")),
            "videoType": _str(_nav(watch, "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType")),
        }
    playlist = _nav(value, "watchPlaylistEndpoint")
    if isinstance(playlist, dict):
        return {"videoId": "", "playlistId": _str(playlist.get("playlistId")), "params": _str(playlist.get("params")), "videoType": ""}
    return {}


def _strip_vl(value: str) -> str:
    return value[2:] if value.startswith("VL") else value


def _is_mix_playlist(playlist_id: str) -> bool:
    # RD… lists are radios and mixes (RDAMVM song radio, RDEM artist radio, RDTMAK
    # supermix). RDCLAK lists are YouTube Music's curated playlists, played in order.
    return playlist_id.startswith("RD") and not playlist_id.startswith("RDCLAK")


def parse_tile(renderer: Any) -> Optional[Dict[str, Any]]:
    """One Speed dial tile (a musicTwoRowItemRenderer) as a plain item, or None."""
    if not isinstance(renderer, dict):
        return None
    title = _runs_text(renderer.get("title"))
    subtitle = _runs_text(renderer.get("subtitle"))
    navigation = renderer.get("navigationEndpoint")
    play = _endpoint(_nav(renderer, "thumbnailOverlay", "musicItemThumbnailOverlayRenderer", "content",
                          "musicPlayButtonRenderer", "playNavigationEndpoint"))
    item: Dict[str, Any] = {
        "type": "",
        "id": "",
        "title": title,
        "subtitle": subtitle,
        "thumbnails": _thumbnails(renderer),
        "browseId": "",
        "videoId": "",
        "playlistId": "",
        "params": "",
        "pinned": pin_state(renderer) is True,
    }
    watch = _endpoint(navigation)
    browse = _nav(navigation, "browseEndpoint")
    if watch:
        video_id, playlist_id = watch["videoId"], watch["playlistId"]
        item.update(videoId=video_id, playlistId=playlist_id, params=watch["params"])
        if video_id and watch["videoType"] == "MUSIC_VIDEO_TYPE_PODCAST_EPISODE":
            item.update(type="episode", id=video_id)
        elif playlist_id and (not video_id or (_is_mix_playlist(playlist_id) and playlist_id != "RDAMVM" + video_id)):
            # A station or mix: a radio list, sometimes seeded by a song. A song tile
            # carries no list or its own song radio (RDAMVM + its id).
            item.update(type="mix", id=playlist_id)
        elif video_id:
            item.update(type="song", id=video_id)
    elif isinstance(browse, dict):
        browse_id = _str(browse.get("browseId"))
        page_type = _str(_nav(browse, "browseEndpointContextSupportedConfigs", "browseEndpointContextMusicConfig", "pageType"))
        item["browseId"] = browse_id
        if page_type in ("MUSIC_PAGE_TYPE_ALBUM", "MUSIC_PAGE_TYPE_AUDIOBOOK") or browse_id.startswith("MPRE"):
            item.update(type="album", id=browse_id)
        elif page_type in ("MUSIC_PAGE_TYPE_ARTIST", "MUSIC_PAGE_TYPE_USER_CHANNEL", "MUSIC_PAGE_TYPE_LIBRARY_ARTIST") or browse_id.startswith(("UC", "MPLA")):
            channel = browse_id[4:] if browse_id.startswith("MPLA") else browse_id
            item.update(type="artist", id=channel, browseId=channel)
        elif page_type == "MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE" or browse_id.startswith("MPSP"):
            item.update(type="podcast", id=browse_id)
        elif page_type == "MUSIC_PAGE_TYPE_PLAYLIST" or browse_id.startswith("VL"):
            playlist_id = _strip_vl(browse_id)
            item.update(type="mix" if _is_mix_playlist(playlist_id) else "playlist", id=playlist_id, playlistId=playlist_id)
        if play:
            # The tile's play button: what YouTube Music itself starts from the tile.
            item["videoId"] = item["videoId"] or play["videoId"]
            if item["type"] in ("artist", "mix"):
                item["playlistId"] = play["playlistId"] or item["playlistId"]
                item["params"] = play["params"]
    if item["type"] not in ITEM_TYPES or not item["id"] or not title:
        return None
    return item


def _shelf_body(row: Any) -> Tuple[str, Dict[str, Any], List[Any]]:
    if not isinstance(row, dict):
        return "", {}, []
    body = row.get(CAROUSEL)
    if isinstance(body, dict):
        contents = body.get("contents")
        return CAROUSEL, body, contents if isinstance(contents, list) else []
    body = row.get(GRID)
    if isinstance(body, dict):
        items = body.get("items")
        return GRID, body, items if isinstance(items, list) else []
    return "", {}, []


def shelf_title(row: Any) -> str:
    kind, body, _ = _shelf_body(row)
    if kind == CAROUSEL:
        return _runs_text(_nav(body, "header", "musicCarouselShelfBasicHeaderRenderer", "title"))
    if kind == GRID:
        return _runs_text(_nav(body, "header", "gridHeaderRenderer", "title"))
    return ""


def _image_base(url: Any) -> str:
    """An image URL without its query and its "=s88-..." size suffix, for comparing avatars."""
    text = str(url or "").strip().split("?", 1)[0].split("#", 1)[0]
    if not text.startswith("https://"):
        return ""
    head, _, tail = text.rpartition("/")
    if "=" in tail:
        tail = tail.split("=", 1)[0]
    return (head + "/" + tail).casefold() if tail else ""


def _header(row: Any) -> Dict[str, Any]:
    _kind, body, _entries = _shelf_body(row)
    header = _nav(body, "header", "musicCarouselShelfBasicHeaderRenderer")
    return header if isinstance(header, dict) else {}


def account_header_match(row: Any, account: Optional[Dict[str, Any]]) -> str:
    """How a shelf's header is the signed-in account's own: "name" (the strapline is the
    account name), "avatar" (the header thumbnail is the account photo) or "" (it is not).
    The account (accountName / accountPhotoUrl from get_account_info) is compared in
    memory only. A strapline alone proves nothing: seasonal and editorial shelves have one."""
    if not isinstance(account, dict):
        return ""
    header = _header(row)
    name = " ".join(str(account.get("name") or "").split()).casefold()
    strapline = " ".join(_runs_text(header.get("strapline")).split()).casefold()
    if name and strapline and strapline == name:
        return "name"
    photo = _image_base(account.get("photo"))
    if photo:
        for thumbnail in _thumbnails(header):
            if _image_base(thumbnail.get("url") if isinstance(thumbnail, dict) else "") == photo:
                return "avatar"
    return ""


def _pin_capable(row: Any) -> bool:
    """Most tiles carry YouTube Music's pin entry: only Speed dial and Listen again do."""
    _kind, _body, entries = _shelf_body(row)
    tiles = [entry.get(MTRIR) for entry in entries if isinstance(entry, dict) and isinstance(entry.get(MTRIR), dict)]
    return bool(tiles) and sum(1 for tile in tiles if pin_state(tile) is not None) * 2 >= len(tiles)


def home_rows(response: Any) -> List[Any]:
    """The home feed's shelves, in order: the usual section list, else any shelf found in it."""
    tabs = _nav(response, "contents", "singleColumnBrowseResultsRenderer", "tabs")
    for tab in tabs if isinstance(tabs, list) else []:
        rows = _nav(tab, "tabRenderer", "content", "sectionListRenderer", "contents")
        if isinstance(rows, list):
            return rows
    # Other clients (the mobile one used for OAuth) wrap the list differently: walk it.
    found: List[Any] = []

    def walk(value: Any, depth: int) -> None:
        if depth > 14 or len(found) > 60:
            return
        if isinstance(value, dict):
            if CAROUSEL in value or GRID in value:
                found.append(value)
                return
            for child in value.values():
                walk(child, depth + 1)
        elif isinstance(value, list):
            for child in value:
                walk(child, depth + 1)

    walk(response, 0)
    return found


def _per_column(body: Dict[str, Any]) -> int:
    try:
        return int(str(body.get("numItemsPerColumn") or "1"))
    except ValueError:
        return 1


def _title_key(row: Any) -> str:
    return TITLE_KEYS.get(shelf_title(row).casefold(), "")


def _dedupe(parsed: List[Optional[Dict[str, Any]]], max_items: int) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    seen = set()
    for item in parsed:
        if not item or (item["type"], item["id"]) in seen:
            continue
        seen.add((item["type"], item["id"]))
        items.append(item)
        if len(items) >= max_items:
            break
    return items


def _tiles(row: Any, max_items: int) -> List[Dict[str, Any]]:
    _, _, entries = _shelf_body(row)
    return _dedupe([parse_tile(entry.get(MTRIR) if isinstance(entry, dict) else None) for entry in entries], max_items)


# ---- 1. The Speed dial shelf of the mobile (ANDROID_MUSIC) home feed ----

# How many continuation pages of the mobile home are read, at most, looking for the shelf.
MAX_CONTINUATION_PAGES = 1


def _header_has_thumbnail(row: Any) -> bool:
    return bool(_thumbnails(_header(row)))


def speed_dial_signals(row: Any, account: Optional[Dict[str, Any]] = None) -> List[str]:
    """Why a home shelf is the Speed dial, as fixed keys; [] when it is not.

    Structure first: a carousel or grid whose entries are (at least 4 in 5) two-row tiles,
    laid out as Speed dial is (three or more tiles per column, or a grid). Never a shelf
    named Listen again or Quick picks. Then identity, at least one of:
      - "pins": most tiles carry YouTube Music's pin entry (only Speed dial tiles do);
      - "account_name" / "account_avatar": the header is the signed-in account's own
        (account_header_match; compared in memory, never logged);
      - "title" with "avatar": the shelf is named Speed dial and its header has a picture.
    A title alone, a strapline, a position or a layout never makes a shelf the Speed dial,
    so seasonal, editorial, chart and recommendation shelves never qualify.
    """
    kind, body, entries = _shelf_body(row)
    if not kind:
        return []
    tiles = sum(1 for entry in entries if isinstance(entry, dict) and isinstance(entry.get(MTRIR), dict))
    if tiles < 2 or tiles * 5 < len(entries) * 4:
        return []
    if not (kind == GRID or _per_column(body) >= 3):
        return []
    key = _title_key(row)
    if key in ("listen_again", "quick_picks"):
        return []
    signals: List[str] = []
    titled = key == "speed_dial"
    if titled:
        signals.append("title")
    if _pin_capable(row):
        signals.append("pins")
    how = account_header_match(row, account)
    if how:
        signals.append("account_" + how)
    elif titled and _header_has_thumbnail(row):
        signals.append("avatar")
    if not ("pins" in signals or how or "avatar" in signals):
        return []
    return signals


def find_speed_dial(rows: List[Any], max_items: int = MAX_ITEMS, account: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """The Speed dial shelf among a home feed's shelves.

    {"found", "index", "signals", "kind", "perColumn", "tiles", "items"}: the shelf with the
    most identity signals (speed_dial_signals; the earlier one on a tie, its position is
    otherwise irrelevant). found is False when no shelf qualifies; a shelf that qualifies
    but whose tiles all fail to parse is found with no items.
    """
    best: Optional[Tuple[int, int, List[str]]] = None
    for index, row in enumerate(rows):
        signals = speed_dial_signals(row, account)
        if signals and (best is None or len(signals) > best[0]):
            best = (len(signals), index, signals)
    if best is None:
        return {"found": False, "index": -1, "signals": [], "kind": "", "perColumn": 0, "tiles": 0, "items": []}
    _count, index, signals = best
    kind, body, entries = _shelf_body(rows[index])
    return {"found": True, "index": index, "signals": signals, "kind": kind,
            "perColumn": _per_column(body) if kind == CAROUSEL else 0, "tiles": len(entries),
            "items": _tiles(rows[index], max_items)}


def logged_in(response: Any) -> Optional[bool]:
    """Whether YouTube answered as the signed-in account: its responseContext carries
    GFEEDBACK's "logged_in" ("1" or "0"). None when the answer does not say."""
    services = _nav(response, "responseContext", "serviceTrackingParams")
    for service in services if isinstance(services, list) else []:
        params = service.get("params") if isinstance(service, dict) else None
        for param in params if isinstance(params, list) else []:
            if isinstance(param, dict) and param.get("key") == "logged_in":
                value = _str(param.get("value"))
                if value in ("0", "1"):
                    return value == "1"
    return None


# ---- 2. The dial built from the listening history ----

PODCAST_EPISODE = "MUSIC_VIDEO_TYPE_PODCAST_EPISODE"
# An artist gets a tile of its own once it is behind this many distinct history tiles.
ARTIST_MIN_ENTRIES = 3
# At most this many artists get their own picture looked up (one request each, cached).
MAX_ARTIST_TILES = 3
# Quick Access shows the dial three tiles wide; "beside" is read on that grid.
GRID_COLUMNS = 3
# Tile picture size asked from YouTube's image server for history items (its history
# answer carries 60 and 120 pixel thumbnails).
HISTORY_THUMBNAIL_SIZE = 544
_SIZE_SUFFIX = re.compile(r"=w\d+-h\d+")


def _sized_thumbnails(value: Any) -> List[Dict[str, Any]]:
    """A history track's thumbnails, plus a larger copy of the last one when YouTube's
    image server can resize it (googleusercontent / ggpht "=wN-hN" URLs)."""
    thumbnails = [entry for entry in value if isinstance(entry, dict) and isinstance(entry.get("url"), str) and entry.get("url")] \
        if isinstance(value, list) else []
    if thumbnails:
        url = str(thumbnails[-1]["url"])
        if ("googleusercontent.com" in url or "ggpht.com" in url) and _SIZE_SUFFIX.search(url):
            size = HISTORY_THUMBNAIL_SIZE
            thumbnails = thumbnails + [{"url": _SIZE_SUFFIX.sub(f"=w{size}-h{size}", url, count=1), "width": size, "height": size}]
    return thumbnails


def _artists(track: Dict[str, Any]) -> List[Dict[str, str]]:
    found: List[Dict[str, str]] = []
    for artist in track.get("artists") or []:
        if isinstance(artist, dict) and _str(artist.get("name")):
            found.append({"name": _str(artist.get("name")), "id": _str(artist.get("id"))})
    return found


def _history_item(kind: str, item_id: str, title: str, subtitle: str, thumbnails: List[Dict[str, Any]], **ids: str) -> Dict[str, Any]:
    item: Dict[str, Any] = {"type": kind, "id": item_id, "title": title, "subtitle": subtitle, "thumbnails": thumbnails,
                            "browseId": "", "videoId": "", "playlistId": "", "params": "", "pinned": False}
    item.update(ids)
    return item


def _history_entries(tracks: Any) -> Tuple[List[Tuple[Dict[str, Any], List[Dict[str, str]]]], int]:
    """The history's distinct albums, songs and episodes (newest first), each with the
    artists behind it, and the number of tracks read."""
    entries: List[Tuple[Dict[str, Any], List[Dict[str, str]]]] = []
    seen = set()
    count = 0
    for track in tracks if isinstance(tracks, list) else []:
        if not isinstance(track, dict):
            continue
        count += 1
        video_id = _str(track.get("videoId"))
        title = _str(track.get("title"))
        artists = _artists(track)
        names = ", ".join(artist["name"] for artist in artists)
        album = track.get("album") if isinstance(track.get("album"), dict) else {}
        album_id = _str(album.get("id"))
        album_name = _str(album.get("name"))
        thumbnails = _sized_thumbnails(track.get("thumbnails"))
        if video_id and track.get("videoType") == PODCAST_EPISODE:
            if not title:
                continue
            item = _history_item("episode", video_id, title, " • ".join(part for part in ("Episode", names) if part),
                                 thumbnails, videoId=video_id)
        elif album_id.startswith("MPRE") and album_name:
            item = _history_item("album", album_id, album_name, " • ".join(part for part in ("Album", names) if part),
                                 thumbnails, browseId=album_id)
        elif video_id and title:
            item = _history_item("song", video_id, title, " • ".join(part for part in ("Song", names) if part),
                                 thumbnails, videoId=video_id)
        else:
            continue
        key = (item["type"], item["id"])
        if key in seen:
            continue
        seen.add(key)
        entries.append((item, artists if item["type"] != "episode" else []))
    return entries, count


def history_artist_candidates(tracks: Any, limit: int = MAX_ARTIST_TILES) -> List[Dict[str, str]]:
    """Artists behind ARTIST_MIN_ENTRIES or more distinct history tiles, most recent first
    ({"id", "name"}): the ones worth a tile of their own if their own picture is found."""
    entries, _count = _history_entries(tracks)
    by_artist: Dict[str, int] = {}
    names: Dict[str, str] = {}
    order: List[str] = []
    for _item, artists in entries:
        for artist in artists:
            channel = artist["id"]
            if not channel.startswith("UC"):
                continue
            if channel not in by_artist:
                order.append(channel)
                names[channel] = artist["name"]
            by_artist[channel] = by_artist.get(channel, 0) + 1
    return [{"id": channel, "name": names[channel]} for channel in order
            if by_artist[channel] >= ARTIST_MIN_ENTRIES][:max(0, int(limit))]


def _touches(owners: List[set], position: int, artist: str, columns: int) -> bool:
    """Whether the tile at `position` sits beside (left, right, above or below in a grid of
    `columns`) a tile by `artist`. Left and right are read in list order, so a row break
    still counts as beside: stricter than the grid needs, and right for any width."""
    for other in (position - 1, position + 1, position - columns, position + columns):
        if 0 <= other < len(owners) and other != position and artist in owners[other]:
            return True
    return False


def history_items(tracks: Any, max_items: int = MAX_ITEMS, artist_images: Optional[Dict[str, Any]] = None,
                  columns: int = GRID_COLUMNS) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    """Speed dial items from ytmusicapi get_history (newest first), and counts for the log.

    Each history track becomes, in order of its most recent play: its album (when it has
    one), else the song itself (a music video, a single without an album), or a podcast
    episode. Duplicates are dropped, so the dial is the most recent distinct things listened
    to. The history has no playlist context, so no playlists.

    Artist tiles: an artist behind ARTIST_MIN_ENTRIES or more of those gets a tile
    only when `artist_images` holds a picture of the artist itself (channel id -> thumbnails,
    fetched by the service), never one of its albums' covers, and that tile is never placed
    beside one of the artist's own albums or songs (see _touches); when no such place is
    left within max_items the artist gets no tile. Counts: {"tracks", "album", "song",
    "episode", "artist"}; no titles or ids.
    """
    counts = {"tracks": 0, "album": 0, "song": 0, "episode": 0, "artist": 0}
    entries, counts["tracks"] = _history_entries(tracks)
    entries = entries[:max_items]
    items = [item for item, _artists in entries]
    owners = [{artist["id"] for artist in artists if artist["id"]} for _item, artists in entries]
    shown_art = {_image_base(entry.get("url")) for item in items for entry in item["thumbnails"]} - {""}
    images = artist_images if isinstance(artist_images, dict) else {}
    for candidate in history_artist_candidates(tracks, limit=len(images) or 0):
        channel = candidate["id"]
        thumbnails = _sized_thumbnails(images.get(channel))
        bases = {_image_base(entry.get("url")) for entry in thumbnails} - {""}
        if not thumbnails or not bases or bases & shown_art:
            continue  # no picture of its own, or one of the covers already shown
        newest = next((index for index, artists in enumerate(owners) if channel in artists), len(items))
        for position in range(newest + 1, min(len(items), max_items - 1) + 1):
            trial = owners[:position] + [{channel}] + owners[position:]
            if not _touches(trial, position, channel, columns):
                items.insert(position, _history_item("artist", channel, candidate["name"], "Artist", thumbnails,
                                                     browseId=channel))
                owners = trial
                shown_art |= bases
                break
    items = items[:max_items]
    for item in items:
        counts[item["type"]] = counts.get(item["type"], 0) + 1
    return items, counts


def is_auth_failure(exc: BaseException) -> bool:
    """Whether a failed request failed because YouTube no longer accepts the stored sign-in
    (HTTP 401/403, or ytmusicapi's own "provide authentication" / sign-in wording)."""
    text = " ".join(str(exc).split()).casefold()
    if "http 401" in text or "http 403" in text:
        return True
    return any(word in text for word in ("provide authentication", "sign in", "signed in", "log in", "logged in",
                                         "login required", "not logged"))


def is_parser_error(exc: BaseException) -> bool:
    """ytmusicapi's navigation failures: a response shape it cannot read, not a network fault."""
    text = str(exc)
    return text.startswith("Unable to find") or isinstance(exc, (KeyError, IndexError)) or "using path [" in text


def short_error(exc: BaseException, limit: int = 160) -> str:
    """An exception's text for the log, cut before any echoed response body."""
    text = " ".join(str(exc).split())
    for marker in (" on {", " on ["):
        if marker in text:
            return text[:text.index(marker)][:limit] + " on <response>"
    return text[:limit]


def continuation_token(response: Any) -> str:
    """The token for the home feed's next page: from the first page's section list or from
    a continuation page; "" when there is none."""
    lists = (
        _nav(response, "contents", "singleColumnBrowseResultsRenderer", "tabs", 0, "tabRenderer", "content", "sectionListRenderer"),
        _nav(response, "continuationContents", "sectionListContinuation"),
    )
    for section in lists:
        token = _str(_nav(section, "continuations", 0, "nextContinuationData", "continuation"))
        if token:
            return token
    return ""


def continuation_rows(response: Any) -> List[Any]:
    """The shelves of a home continuation page."""
    rows = _nav(response, "continuationContents", "sectionListContinuation", "contents")
    return rows if isinstance(rows, list) else []


def _renderer_name(value: Any) -> str:
    if isinstance(value, dict):
        for key in value:
            if isinstance(key, str) and key.endswith("Renderer"):
                return key
        for key in value:
            if isinstance(key, str):
                return key[:60]
    return type(value).__name__


def _wrapper_name(response: Any) -> str:
    if _nav(response, "contents", "singleColumnBrowseResultsRenderer", "tabs"):
        return "singleColumnBrowseResultsRenderer"
    if _nav(response, "contents", "twoColumnBrowseResultsRenderer"):
        return "twoColumnBrowseResultsRenderer"
    contents = _nav(response, "contents")
    return _renderer_name(contents) if contents is not None else "none"


def summarize_home(response: Any, max_rows: int = 12) -> Dict[str, Any]:
    """The structure of a home response, safe to log.

    Per top-level shelf: its renderer type, a set of header-feature flags, items per
    column, the item count, the item renderer types with counts, and how many items
    carry a pin entry. A known English shelf name appears only as a fixed key
    (title=listen_again); no text, id, URL or account detail is ever copied.
    """
    rows = home_rows(response)
    summary_rows: List[Dict[str, Any]] = []
    for row in rows[:max_rows]:
        kind, body, entries = _shelf_body(row)
        renderer = kind or _renderer_name(row)
        flags: List[str] = []
        header = (_nav(body, "header", "musicCarouselShelfBasicHeaderRenderer")
                  or _nav(body, "header", "gridHeaderRenderer") or {}) if kind else {}
        if isinstance(header, dict) and header:
            if _runs_text(header.get("title")):
                flags.append("title")
            if _runs_text(header.get("strapline")):
                flags.append("strapline")
            if _nav(header, "thumbnail"):
                flags.append("avatar")
            if _nav(header, "moreContentButton"):
                flags.append("more")
        key = _title_key(row) if kind else ""
        if key:
            flags.append("title=" + key)
        types: Dict[str, int] = {}
        pins = 0
        for entry in entries:
            name = _renderer_name(entry)
            types[name] = types.get(name, 0) + 1
            inner = entry.get(name) if isinstance(entry, dict) else None
            if pin_state(inner) is not None:
                pins += 1
        summary_rows.append({
            "renderer": renderer,
            "header": flags,
            "perColumn": _per_column(body) if kind else 0,
            "items": len(entries),
            "itemTypes": types,
            "pins": pins,
        })
    continuation = bool(_nav(response, "contents", "singleColumnBrowseResultsRenderer", "tabs", 0, "tabRenderer",
                             "content", "sectionListRenderer", "continuations"))
    return {"wrapper": _wrapper_name(response), "rows": len(rows), "continuation": continuation, "shelves": summary_rows}


def format_summary(summary: Dict[str, Any]) -> str:
    """summarize_home's answer on one log line."""
    parts = [f"wrapper={summary.get('wrapper')} rows={summary.get('rows')} continuation={'yes' if summary.get('continuation') else 'no'}"]
    for index, row in enumerate(summary.get("shelves") or []):
        types = ",".join(f"{name}:{count}" for name, count in sorted((row.get("itemTypes") or {}).items()))
        parts.append(f"#{index} {row.get('renderer')}[{','.join(row.get('header') or []) or '-'}] perColumn={row.get('perColumn')} "
                     f"items={row.get('items')} ({types or '-'}) pins={row.get('pins')}")
    return " | ".join(parts)


def queue_request(item: Any) -> Dict[str, Any]:
    """How the backend builds the play queue for a song, mix or artist tile.

    {"mode": "watch", "videoId", "playlistId", "radio", "shuffle"} for a watch queue
    (ytmusicapi get_watch_playlist), {"mode": "artist", "channelId"} for an artist
    without a play button (artist radio, else top songs), {"mode": "none"} otherwise.
    """
    if not isinstance(item, dict):
        return {"mode": "none"}
    kind = _str(item.get("type"))
    video_id = _str(item.get("videoId"))
    playlist_id = _strip_vl(_str(item.get("playlistId")))
    params = _str(item.get("params"))
    if kind == "song":
        video_id = video_id or _str(item.get("id"))
        if not video_id:
            return {"mode": "none"}
        # Song radio, as YouTube Music starts it from a song: the song first, then RDAMVM + id.
        return {"mode": "watch", "videoId": video_id, "playlistId": "RDAMVM" + video_id, "radio": False, "shuffle": False}
    if kind == "mix":
        playlist_id = playlist_id or _strip_vl(_str(item.get("id")))
        if not playlist_id:
            return {"mode": "none"}
        return {"mode": "watch", "videoId": video_id, "playlistId": playlist_id,
                "radio": params in RADIO_PARAMS, "shuffle": params in SHUFFLE_PARAMS}
    if kind == "artist":
        if playlist_id or video_id:
            # The tile's own play button (usually the artist's radio or a shuffle of their songs).
            return {"mode": "watch", "videoId": video_id, "playlistId": playlist_id,
                    "radio": params in RADIO_PARAMS, "shuffle": params in SHUFFLE_PARAMS and bool(playlist_id)}
        channel = _str(item.get("browseId")) or _str(item.get("id"))
        return {"mode": "artist", "channelId": channel} if channel else {"mode": "none"}
    return {"mode": "none"}
