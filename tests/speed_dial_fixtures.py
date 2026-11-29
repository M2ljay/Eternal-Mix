"""Home-feed responses shaped like YouTube Music's ``browse`` answer for ``FEmusic_home``.

No live capture is committed (it would hold the account's name, avatar and listening
history). The shapes are rebuilt from:
  - ytmusicapi's navigation paths for the home feed and two-row tiles
    (vendor/ytmusicapi/navigation.py: SINGLE_COLUMN_TAB, SECTION_LIST, CAROUSEL,
    CAROUSEL_TITLE, MTRIR, MRLIR, TITLE, SUBTITLE_RUNS, THUMBNAIL_RENDERER,
    THUMBNAIL_OVERLAY_NAVIGATION, MENU_ITEMS, PAGE_TYPE), its tile parsers
    (parsers/browsing.py parse_album, parse_playlist, parse_related_artist,
    parse_watch_playlist, parse_song; parsers/podcasts.py parse_podcast) and its pin
    menu reading (parsers/songs.py parse_song_menu_data: KEEP / KEEP_OFF);
  - how two other YouTube Music clients recognise the Speed dial shelf: Mochy-Music's
    innertube HomePage.kt (numItemsPerColumn >= 3, header thumbnail, all two-row
    tiles) and Prism's innertube Parser.kt (stacked card shelves, ``gridRenderer``
    shelves with ``items``, station tiles as watch endpoints with an RD list).
Ids are made up but keep YouTube's prefixes (MPRE albums, VL/PL playlists, UC channels,
MPSP podcast shows, RD radios, OLAK album lists, RDCLAK curated playlists).
"""
from __future__ import annotations

import copy
from typing import Any, Dict, List, Optional

ALBUM = "MUSIC_PAGE_TYPE_ALBUM"
ARTIST = "MUSIC_PAGE_TYPE_ARTIST"
LIBRARY_ARTIST = "MUSIC_PAGE_TYPE_LIBRARY_ARTIST"
PLAYLIST = "MUSIC_PAGE_TYPE_PLAYLIST"
PODCAST = "MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE"
EPISODE_VIDEO = "MUSIC_VIDEO_TYPE_PODCAST_EPISODE"


def thumbs(seed: str, sizes=(226, 544)) -> Dict[str, Any]:
    return {"thumbnails": [{"url": f"https://lh3.googleusercontent.com/{seed}=w{s}-h{s}-l90-rj", "width": s, "height": s} for s in sizes]}


def browse(browse_id: str, page_type: str) -> Dict[str, Any]:
    return {"clickTrackingParams": "CAE=", "browseEndpoint": {"browseId": browse_id, "browseEndpointContextSupportedConfigs": {
        "browseEndpointContextMusicConfig": {"pageType": page_type}}}}


def watch(video_id: str, playlist_id: Optional[str] = None, params: Optional[str] = None, video_type: str = "MUSIC_VIDEO_TYPE_ATV") -> Dict[str, Any]:
    endpoint: Dict[str, Any] = {"videoId": video_id, "watchEndpointMusicSupportedConfigs": {"watchEndpointMusicConfig": {"musicVideoType": video_type}}}
    if playlist_id:
        endpoint["playlistId"] = playlist_id
    if params:
        endpoint["params"] = params
    return {"clickTrackingParams": "CAE=", "watchEndpoint": endpoint}


def watch_playlist(playlist_id: str, params: Optional[str] = None) -> Dict[str, Any]:
    endpoint: Dict[str, Any] = {"playlistId": playlist_id}
    if params:
        endpoint["params"] = params
    return {"clickTrackingParams": "CAE=", "watchPlaylistEndpoint": endpoint}


def pin_menu(pinned: Optional[bool]) -> Dict[str, Any]:
    items: List[Dict[str, Any]] = [
        {"menuNavigationItemRenderer": {"text": {"runs": [{"text": "Start radio"}]}, "icon": {"iconType": "MIX"}}},
        {"toggleMenuServiceItemRenderer": {"defaultIcon": {"iconType": "BOOKMARK_BORDER"}, "toggledIcon": {"iconType": "BOOKMARK"},
                                           "defaultServiceEndpoint": {"feedbackEndpoint": {"feedbackToken": "lib-add"}}}},
    ]
    if pinned is not None:
        default, toggled = ("KEEP_OFF", "KEEP") if pinned else ("KEEP", "KEEP_OFF")
        items.append({"toggleMenuServiceItemRenderer": {
            "defaultText": {"runs": [{"text": "Unpin from Speed dial" if pinned else "Pin to Speed dial"}]},
            "defaultIcon": {"iconType": default}, "toggledIcon": {"iconType": toggled},
            "defaultServiceEndpoint": {"feedbackEndpoint": {"feedbackToken": "pin-a"}},
            "toggledServiceEndpoint": {"feedbackEndpoint": {"feedbackToken": "pin-b"}}}})
    return {"menuRenderer": {"items": items}}


def tile(title: str, subtitle: List[str], navigation: Dict[str, Any], *, seed: str, play: Optional[Dict[str, Any]] = None,
         pinned: Optional[bool] = False, circle: bool = False) -> Dict[str, Any]:
    runs: List[Dict[str, Any]] = []
    for index, text in enumerate(subtitle):
        if index:
            runs.append({"text": " • "})
        runs.append({"text": text})
    renderer: Dict[str, Any] = {
        "thumbnailRenderer": {"musicThumbnailRenderer": {"thumbnail": thumbs(seed),
                                                         "thumbnailCrop": "MUSIC_THUMBNAIL_CROP_CIRCLE" if circle else "MUSIC_THUMBNAIL_CROP_UNSPECIFIED",
                                                         "thumbnailScale": "MUSIC_THUMBNAIL_SCALE_ASPECT_FILL"}},
        "aspectRatio": "MUSIC_TWO_ROW_ITEM_THUMBNAIL_ASPECT_RATIO_SQUARE",
        "title": {"runs": [{"text": title, "navigationEndpoint": navigation}]},
        "subtitle": {"runs": runs},
        "navigationEndpoint": navigation,
        "trackingParams": "CAE=",
        "menu": pin_menu(pinned),
    }
    if play:
        renderer["thumbnailOverlay"] = {"musicItemThumbnailOverlayRenderer": {
            "background": {"verticalGradient": {"gradientLayerColors": ["0", "0"]}},
            "content": {"musicPlayButtonRenderer": {"playNavigationEndpoint": play, "playIcon": {"iconType": "PLAY_ARROW"}}},
            "contentPosition": "MUSIC_ITEM_THUMBNAIL_OVERLAY_CONTENT_POSITION_CENTERED", "displayStyle": "MUSIC_ITEM_THUMBNAIL_OVERLAY_DISPLAY_STYLE_PERSISTENT"}}
    return {"musicTwoRowItemRenderer": renderer}


def speed_dial_tiles() -> List[Dict[str, Any]]:
    """One tile of every kind, in the order the tests expect."""
    return [
        tile("Gravity", ["Song", "yetep"], watch("EludZd6lfts", "RDAMVMEludZd6lfts"), seed="song", pinned=True),
        tile("Sentiment", ["Album", "Chill Satellite"], browse("MPREb_QtqXtd2xZMR", ALBUM), seed="album",
             play=watch_playlist("OLAK5uy_album000000000000000000000000000", "wAEB")),
        tile("Late Night Drive", ["Playlist", "Test User", "42 songs"], browse("VLPLz7-xrYmULdSLRZGk-6GKUtaBZcgQNwel", PLAYLIST), seed="pl",
             play=watch_playlist("PLz7-xrYmULdSLRZGk-6GKUtaBZcgQNwel")),
        tile("Chill Satellite", ["Artist", "374K subscribers"], browse("UCrPLFBWdOroD57bkqPbZJog", ARTIST), seed="artist",
             play=watch_playlist("RDEMrPLFBWdOroD57bkqPbZJog", "wAEB"), circle=True, pinned=True),
        tile("My Supermix", ["Mix", "yetep, Chill Satellite and more"], watch("bR5l0hJDnX8", "RDTMAK5uy_supermix0000000000000000000000", "wAEB8gECAQ%3D%3D"),
             seed="supermix"),
        tile("Two Steps From Hell Radio", ["Station", "Two Steps From Hell"], watch_playlist("RDEMtwosteps0000000000"), seed="station"),
        tile("Chill Hits", ["Playlist", "YouTube Music"], browse("VLRDCLAK5uy_chillhits000000000000000000", PLAYLIST), seed="curated"),
        tile("The Daily Show", ["Podcast", "Test Network"], browse("MPSPPLtestpodcast00000000000000000000", PODCAST), seed="podcast"),
        tile("Episode 42: Keys", ["Episode", "The Daily Show"], watch("ep42videoid", video_type=EPISODE_VIDEO), seed="episode"),
        tile("Saved Artist", ["Artist"], browse("MPLAUCsavedartist00000000000", LIBRARY_ARTIST), seed="libartist", circle=True),
        tile("Daily Mix 1", ["Mix"], browse("VLRDAMPLsomemix000000000000", PLAYLIST), seed="dailymix"),
    ]


def speed_dial_shelf(tiles: Optional[List[Dict[str, Any]]] = None, *, title: str = "Speed dial", per_column: str = "3",
                     avatar: bool = True, strapline: bool = True) -> Dict[str, Any]:
    header: Dict[str, Any] = {"title": {"runs": [{"text": title}]}, "headerStyle": "MUSIC_CAROUSEL_SHELF_HEADER_STYLE_DEFAULT"}
    if strapline:
        header["strapline"] = {"runs": [{"text": "Test User"}]}
    if avatar:
        header["thumbnail"] = {"musicThumbnailRenderer": {"thumbnail": thumbs("avatar", (88,)), "thumbnailCrop": "MUSIC_THUMBNAIL_CROP_CIRCLE"}}
    return {"musicCarouselShelfRenderer": {
        "header": {"musicCarouselShelfBasicHeaderRenderer": header},
        "contents": speed_dial_tiles() if tiles is None else tiles,
        "trackingParams": "CAE=",
        "itemSize": "COLLECTION_STYLE_ITEM_SIZE_SMALL",
        "numItemsPerColumn": per_column,
    }}


def quick_picks() -> Dict[str, Any]:
    def row(video_id: str, title: str) -> Dict[str, Any]:
        return {"musicResponsiveListItemRenderer": {
            "flexColumns": [{"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": title, "navigationEndpoint": watch(video_id)}]}}}],
            "overlay": {"musicItemThumbnailOverlayRenderer": {"content": {"musicPlayButtonRenderer": {
                "playNavigationEndpoint": watch(video_id, "RDAMVM" + video_id)}}}},
            "menu": pin_menu(None)}}
    return {"musicCarouselShelfRenderer": {
        "header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": "Quick picks"}]}, "strapline": {"runs": [{"text": "Start radio from a song"}]}}},
        "contents": [row(f"qp{index:09d}", f"Quick pick {index}") for index in range(8)],
        "numItemsPerColumn": "4"}}


def plain_shelf(title: str, *, avatar: bool = False, strapline: Optional[str] = None) -> Dict[str, Any]:
    header: Dict[str, Any] = {"title": {"runs": [{"text": title}]}}
    if strapline:
        header["strapline"] = {"runs": [{"text": strapline}]}
    if avatar:
        header["thumbnail"] = {"musicThumbnailRenderer": {"thumbnail": thumbs("similar", (88,))}}
    tiles = [tile(f"{title} album {index}", ["Album", "Someone"], browse(f"MPREb_{title[:4]}{index:05d}", ALBUM), seed=f"{title}{index}", pinned=None)
             for index in range(6)]
    return {"musicCarouselShelfRenderer": {"header": {"musicCarouselShelfBasicHeaderRenderer": header}, "contents": tiles}}


def home(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {"responseContext": {"serviceTrackingParams": []}, "contents": {"singleColumnBrowseResultsRenderer": {"tabs": [{"tabRenderer": {
        "endpoint": {"browseEndpoint": {"browseId": "FEmusic_home"}}, "title": "Home", "selected": True,
        "content": {"sectionListRenderer": {"contents": copy.deepcopy(rows), "trackingParams": "CAE="}}}}]}}}


def full_home() -> Dict[str, Any]:
    """Speed dial first, then the shelves that must not be taken for it."""
    return home([
        speed_dial_shelf(),
        quick_picks(),
        plain_shelf("More from Chill Satellite", avatar=True, strapline="SIMILAR TO"),
        plain_shelf("Recommended albums"),
    ])


# Web home feeds without Speed dial (WEB_REMIX, signed in). A 2024 report and the web
# client's own home show "Listen again" and/or "Quick picks" as the first shelves there;
# Speed dial may exist only in the mobile apps. Shapes from ytmusicapi's navigation paths
# (CAROUSEL, MTRIR, MRLIR, flexColumns, playlistItemData) and parse_mixed_content.

def listen_again_shelf(*, per_column: str = "2") -> Dict[str, Any]:
    """Listen again: stacked two-row tiles of mixed kinds from the history, avatar and name in the header."""
    tiles = [
        tile("Sentiment", ["Album", "Chill Satellite"], browse("MPREb_listenagain0001", ALBUM), seed="la-album",
             play=watch_playlist("OLAK5uy_listenagain000000000000000000000"), pinned=False),
        tile("Late Night Drive", ["Playlist", "Test User"], browse("VLPLlistenagain00000000000000000000", PLAYLIST), seed="la-pl",
             play=watch_playlist("PLlistenagain00000000000000000000"), pinned=False),
        tile("Chill Satellite", ["Artist", "374K subscribers"], browse("UClistenagainartist0000000", ARTIST), seed="la-artist",
             play=watch_playlist("RDEMlistenagainartist0000", "wAEB"), circle=True, pinned=False),
        tile("Gravity", ["Song", "yetep"], watch("LAsong00001", "RDAMVMLAsong00001"), seed="la-song", pinned=False),
        tile("Second Album", ["Album", "Someone"], browse("MPREb_listenagain0002", ALBUM), seed="la-album2", pinned=False),
        tile("Gym Mix", ["Playlist", "Test User"], browse("VLPLlistenagaingym000000000000000", PLAYLIST), seed="la-gym", pinned=False),
    ]
    return speed_dial_shelf(tiles, title="Listen again", per_column=per_column)


def web_quick_picks(count: int = 8) -> Dict[str, Any]:
    """Quick picks as the web client sends it: song rows (musicResponsiveListItemRenderer), 4 per column."""
    def row(index: int) -> Dict[str, Any]:
        video_id = f"QPweb{index:06d}"
        return {"musicResponsiveListItemRenderer": {
            "thumbnail": {"musicThumbnailRenderer": {"thumbnail": thumbs(f"qp{index}", (60, 120))}},
            "flexColumns": [
                {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": f"Quick song {index}", "navigationEndpoint": watch(video_id)}]}}},
                {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": f"Singer {index}"}, {"text": " • "}, {"text": f"Record {index}"}]}}},
            ],
            "overlay": {"musicItemThumbnailOverlayRenderer": {"content": {"musicPlayButtonRenderer": {
                "playNavigationEndpoint": watch(video_id, "RDAMVM" + video_id)}}}},
            "playlistItemData": {"videoId": video_id},
            "menu": pin_menu(None)}}
    return {"musicCarouselShelfRenderer": {
        "header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": "Quick picks"}]},
                                                             "strapline": {"runs": [{"text": "Start radio from a song"}]}}},
        "contents": [row(index) for index in range(count)],
        "numItemsPerColumn": "4"}}


def mixes_shelf() -> Dict[str, Any]:
    """"Mixed for you": one kind (mixes) only, so never Listen again."""
    tiles = [tile(f"My Mix {index}", ["Mix"], watch_playlist(f"RDTMAK5uy_webmix{index:020d}"), seed=f"mix{index}", pinned=None)
             for index in range(5)]
    return {"musicCarouselShelfRenderer": {"header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": "Mixed for you"}]}}},
                                           "contents": tiles}}


def web_home_listen_again() -> Dict[str, Any]:
    """Web home: Quick picks first, Listen again second, no Speed dial."""
    return home([web_quick_picks(), listen_again_shelf(), mixes_shelf(), plain_shelf("Recommended albums")])


def web_home_quick_picks_only() -> Dict[str, Any]:
    """Web home with Quick picks but no Listen again (history paused or new account)."""
    return home([web_quick_picks(), mixes_shelf(),
                 plain_shelf("More from Chill Satellite", avatar=True, strapline="SIMILAR TO"), plain_shelf("Recommended albums")])


def web_home_nothing_usable() -> Dict[str, Any]:
    return home([mixes_shelf(), plain_shelf("Recommended albums")])


def text_leaves(value: Any) -> List[str]:
    """Every title, name, id, URL and token-like string of a fixture: none may reach the log."""
    found: List[str] = []
    keys = {"text", "url", "browseId", "videoId", "playlistId", "params", "feedbackToken"}

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            for key, child in node.items():
                if key in keys and isinstance(child, str) and len(child.strip()) >= 4:
                    found.append(child)
                walk(child)
        elif isinstance(node, list):
            for child in node:
                walk(child)

    walk(value)
    return found


# ---- Shapes from a real NowPlaying.log (2026-11-27), structure only ----
# "#N musicCarouselShelfRenderer[title,strapline] perColumn=1 items=10 (musicTwoRowItemRenderer:10)"

def logged_two_row_shelf(title: str, *, strapline: Optional[str] = None, prefix: str = "x") -> Dict[str, Any]:
    header: Dict[str, Any] = {"title": {"runs": [{"text": title}]}}
    if strapline:
        header["strapline"] = {"runs": [{"text": strapline}]}
    tiles = [tile(f"{title} {index}", ["Album", "Someone"], browse(f"MPREb_{prefix}{index:05d}", ALBUM), seed=f"{prefix}{index}", pinned=None)
             for index in range(10)]
    return {"musicCarouselShelfRenderer": {"header": {"musicCarouselShelfBasicHeaderRenderer": header}, "contents": tiles,
                                           "numItemsPerColumn": "1"}}


def logged_quick_picks(count: int = 20) -> Dict[str, Any]:
    """[title,more,title=quick_picks] perColumn=4 items=20 (musicResponsiveListItemRenderer:20)."""
    shelf = web_quick_picks(count)
    header = shelf["musicCarouselShelfRenderer"]["header"]["musicCarouselShelfBasicHeaderRenderer"]
    header.pop("strapline", None)
    header["moreContentButton"] = {"buttonRenderer": {"text": {"runs": [{"text": "Play all"}]}}}
    shelf["musicCarouselShelfRenderer"]["numItemsPerColumn"] = "4"
    return shelf


def tastebuilder() -> Dict[str, Any]:
    return {"musicTastebuilderShelfRenderer": {"trackingParams": "CAE="}}


def home_page(rows: List[Dict[str, Any]], token: str = "") -> Dict[str, Any]:
    """A first home page; with a token it says continuation=yes."""
    response = home(rows)
    if token:
        section = response["contents"]["singleColumnBrowseResultsRenderer"]["tabs"][0]["tabRenderer"]["content"]["sectionListRenderer"]
        section["continuations"] = [{"nextContinuationData": {"continuation": token, "clickTrackingParams": "CAE="}}]
    return response


def continuation_page(rows: List[Dict[str, Any]], token: str = "") -> Dict[str, Any]:
    section: Dict[str, Any] = {"contents": copy.deepcopy(rows), "trackingParams": "CAE="}
    if token:
        section["continuations"] = [{"nextContinuationData": {"continuation": token}}]
    return {"responseContext": {}, "continuationContents": {"sectionListContinuation": section}}


def logged_home_2330() -> Dict[str, Any]:
    """23:30 and 23:51: #0 [title], #1 [title,strapline], #2 tastebuilder; continuation=yes."""
    return home_page([logged_two_row_shelf("Albums for you", prefix="a"),
                      logged_two_row_shelf("Mixed for you", strapline="Test User", prefix="b"), tastebuilder()], "tok1")


def logged_home_0156() -> Dict[str, Any]:
    """01:56: #0 [title,strapline], #1 quick picks, #2 tastebuilder; continuation=yes."""
    return home_page([logged_two_row_shelf("Mixed for you", strapline="Test User", prefix="b"), logged_quick_picks(), tastebuilder()], "tok1")


def logged_home_2257() -> Dict[str, Any]:
    """22:57: #0 quick picks, #1 [title], #2 tastebuilder; continuation=yes."""
    return home_page([logged_quick_picks(), logged_two_row_shelf("Albums for you", prefix="a"), tastebuilder()], "tok1")


def holiday_shelf(*, per_column: str = "1", avatar: bool = False) -> Dict[str, Any]:
    """A seasonal shelf: a title, a strapline that is a label (not the account), ten two-row
    tiles of mixed kinds without pin entries. 2026-11-28 00:13 took one for Listen again."""
    header: Dict[str, Any] = {"title": {"runs": [{"text": "Christmas hits"}]}, "strapline": {"runs": [{"text": "Holiday season"}]}}
    if avatar:
        header["thumbnail"] = {"musicThumbnailRenderer": {"thumbnail": thumbs("holiday-art", (88,))}}
    tiles = []
    for index in range(10):
        if index % 2:
            tiles.append(tile(f"Christmas Song {index}", ["Song", "Carollers"], watch(f"xmas{index:07d}", f"RDAMVMxmas{index:07d}"), seed=f"x{index}", pinned=None))
        else:
            tiles.append(tile(f"Christmas Album {index}", ["Album", "Carollers"], browse(f"MPREb_xmas{index:05d}", ALBUM), seed=f"x{index}", pinned=None))
    return {"musicCarouselShelfRenderer": {"header": {"musicCarouselShelfBasicHeaderRenderer": header}, "contents": tiles,
                                           "numItemsPerColumn": per_column}}


def logged_home_holiday() -> Dict[str, Any]:
    """#0 holiday [title,strapline], #1 the account's own shelf, #2 tastebuilder."""
    return home_page([holiday_shelf(), logged_two_row_shelf("Mixed for you", strapline="Test User", prefix="b"), tastebuilder()], "tok1")


def logged_home_holiday_only() -> Dict[str, Any]:
    """2026-11-28 00:13: #0 holiday [title,strapline], #1 [title], #2 tastebuilder; no account shelf."""
    return home_page([holiday_shelf(), logged_two_row_shelf("Albums for you", prefix="a"), tastebuilder()])


# ---- 1.1.3: the mobile (ANDROID_MUSIC) home feed and the listening history ----
# The web home (WEB_REMIX) has no Speed dial shelf; the Android app's home does. Its answer
# uses the same singleColumnBrowseResultsRenderer / sectionListRenderer wrapper and the same
# shelf renderers (ytmusicapi reads as_mobile answers with the web navigation paths), and its
# responseContext says whether it answered as the signed-in account (GFEEDBACK logged_in).

def response_context(logged_in: Optional[str] = "1") -> Dict[str, Any]:
    params = [{"key": "has_unlimited_entitlement", "value": "False"}]
    if logged_in is not None:
        params.append({"key": "logged_in", "value": logged_in})
    return {"visitorData": "<redacted>", "serviceTrackingParams": [
        {"service": "CSI", "params": [{"key": "c", "value": "ANDROID_MUSIC"}, {"key": "cver", "value": "7.21.50"}]},
        {"service": "GFEEDBACK", "params": params}]}


def mobile_home(rows: List[Dict[str, Any]], *, logged_in: Optional[str] = "1", token: str = "") -> Dict[str, Any]:
    response = home_page(rows, token)
    response["responseContext"] = response_context(logged_in)
    return response


def generic_grid(title: str, *, per_column: str = "3", avatar: bool = True, strapline: Optional[str] = None,
                 prefix: str = "g") -> Dict[str, Any]:
    """An editorial or chart shelf laid out like Speed dial (three tiles per column under a
    header picture) but with no pin entries and no account header: never the Speed dial."""
    header: Dict[str, Any] = {"title": {"runs": [{"text": title}]}}
    if strapline:
        header["strapline"] = {"runs": [{"text": strapline}]}
    if avatar:
        header["thumbnail"] = {"musicThumbnailRenderer": {"thumbnail": thumbs(f"{prefix}-art", (88,))}}
    tiles = []
    for index in range(9):
        if index % 3 == 0:
            tiles.append(tile(f"{title} song {index}", ["Song", "Popular Singer"], watch(f"{prefix}song{index:05d}", f"RDAMVM{prefix}song{index:05d}"),
                              seed=f"{prefix}{index}", pinned=None))
        else:
            tiles.append(tile(f"{title} album {index}", ["Album", "Popular Band"], browse(f"MPREb_{prefix}{index:05d}", ALBUM),
                              seed=f"{prefix}{index}", pinned=None))
    return {"musicCarouselShelfRenderer": {"header": {"musicCarouselShelfBasicHeaderRenderer": header}, "contents": tiles,
                                           "numItemsPerColumn": per_column}}


def mobile_speed_dial_shelf() -> Dict[str, Any]:
    """The Android app's Speed dial: title, account avatar and name, 3 per column, pin entries."""
    return speed_dial_shelf()


def mobile_home_with_speed_dial(*, position: int = 3) -> Dict[str, Any]:
    """Generic shelves first (Quick picks, a seasonal shelf, charts laid out like Speed dial),
    the real Speed dial further down: its position must not matter."""
    rows: List[Dict[str, Any]] = [
        web_quick_picks(),
        holiday_shelf(per_column="3", avatar=True),
        generic_grid("Top 100 songs", prefix="chart"),
        generic_grid("Popular right now", strapline="Trending", prefix="pop"),
        mixes_shelf(),
    ]
    rows.insert(position, mobile_speed_dial_shelf())
    return mobile_home(rows, token="mtok1")


def mobile_home_without_speed_dial(logged_in: Optional[str] = "1") -> Dict[str, Any]:
    """Only generic shelves, some of them laid out like Speed dial."""
    return mobile_home([web_quick_picks(), holiday_shelf(per_column="3", avatar=True), generic_grid("Top 100 songs", prefix="chart"),
                        generic_grid("Speed dial", avatar=False, prefix="fake"), listen_again_shelf(per_column="3"), mixes_shelf()],
                       logged_in=logged_in)


def history_track(video_id: str, title: str, artists: List[Any], album: Optional[Any] = None, *, played: str = "Today",
                  video_type: str = "MUSIC_VIDEO_TYPE_ATV") -> Dict[str, Any]:
    """One ytmusicapi get_history entry (parsers/playlists.parse_playlist_items plus "played")."""
    return {
        "videoId": video_id,
        "title": title,
        "artists": [{"name": name, "id": channel} for name, channel in artists],
        "album": {"name": album[0], "id": album[1]} if album else None,
        "likeStatus": "INDIFFERENT",
        "inLibrary": False,
        "thumbnails": [{"url": f"https://lh3.googleusercontent.com/h{video_id}=w60-h60-l90-rj", "width": 60, "height": 60},
                       {"url": f"https://lh3.googleusercontent.com/h{video_id}=w120-h120-l90-rj", "width": 120, "height": 120}],
        "isAvailable": True,
        "isExplicit": False,
        "videoType": video_type,
        "views": None,
        "duration": "3:30",
        "duration_seconds": 210,
        "feedbackToken": f"fb-{video_id}",
        "played": played,
    }


def history_tracks() -> List[Dict[str, Any]]:
    """Newest first: repeats, a music video without an album, a podcast episode, an artist
    heard across three albums, and a track with nothing usable."""
    band = ("Chill Satellite", "UCchillsatellite000000000")
    return [
        history_track("hist0000001", "Orbit", [band], ("Sentiment", "MPREb_hist0000001")),
        history_track("hist0000002", "Drift", [band], ("Sentiment", "MPREb_hist0000001")),
        history_track("hist0000003", "Gravity", [("yetep", "UCyetep00000000000000000")], None, video_type="MUSIC_VIDEO_TYPE_OMV"),
        history_track("hist0000004", "Episode 42: Keys", [("The Daily Show", "UCdailyshow0000000000000")], None,
                      video_type="MUSIC_VIDEO_TYPE_PODCAST_EPISODE"),
        history_track("hist0000005", "Lift", [band], ("Second Orbit", "MPREb_hist0000002"), played="Yesterday"),
        history_track("hist0000006", "Echo", [band, ("Guest", "UCguest000000000000000000")], ("Third Orbit", "MPREb_hist0000003"),
                      played="Yesterday"),
        history_track("hist0000001", "Orbit", [band], ("Sentiment", "MPREb_hist0000001"), played="Last week"),
        {"title": "", "videoId": None, "artists": [], "album": None},
        "junk",
    ]


BAND = ("Chill Satellite", "UCchillsatellite000000000")


def artist_picture(name: str) -> List[Dict[str, Any]]:
    """An artist page's own picture (get_artist "thumbnails"), never an album cover."""
    return [{"url": f"https://lh3.googleusercontent.com/artist-{name}=w540-h225-p-l90-rj", "width": 540, "height": 225}]


def spread_history_tracks() -> List[Dict[str, Any]]:
    """The band's newest album, four other things, then two more of the band's albums: the
    band's tile has a place that touches none of its own (index 2 in a grid 3 wide)."""
    others = [("Solo One", "UCsolo1000000000000000000"), ("Solo Two", "UCsolo2000000000000000000"),
              ("Solo Three", "UCsolo3000000000000000000"), ("Solo Four", "UCsolo4000000000000000000")]
    tracks = [history_track("band0000001", "One", [BAND], ("Band Album 1", "MPREb_band00001"))]
    for index, artist in enumerate(others):
        tracks.append(history_track(f"solo000000{index}", f"Solo {index}", [artist], (f"Solo Album {index}", f"MPREb_solo0000{index}")))
    tracks.append(history_track("band0000002", "Two", [BAND], ("Band Album 2", "MPREb_band00002")))
    tracks.append(history_track("band0000003", "Three", [BAND], ("Band Album 3", "MPREb_band00003")))
    return tracks
