"""YouTube Music Speed dial: shelf extraction, play routing, cache and the empty paths (mix_speed_dial.py)."""
import copy
from pathlib import Path
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
for path in (ROOT, ROOT / "tests"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import mix_speed_dial as sd  # noqa: E402
import speed_dial_fixtures as fx  # noqa: E402
import ytmusic_service  # noqa: E402


def by_title(items):
    return {item["title"]: item for item in items}


def extract(response, account=None):
    return sd.find_speed_dial(sd.home_rows(response), account=account)


ACCOUNT = {"name": "Test User", "photo": "https://lh3.googleusercontent.com/avatar=s120"}


class ExtractionTests(unittest.TestCase):
    def test_finds_speed_dial_and_reads_every_tile_kind(self):
        shelf = extract(fx.full_home())
        self.assertTrue(shelf["found"])
        self.assertEqual((shelf["index"], shelf["signals"]), (0, ["title", "pins", "avatar"]))
        items = by_title(shelf["items"])
        self.assertEqual(len(shelf["items"]), len(fx.speed_dial_tiles()))
        expected = {
            "Gravity": ("song", "EludZd6lfts"),
            "Sentiment": ("album", "MPREb_QtqXtd2xZMR"),
            "Late Night Drive": ("playlist", "PLz7-xrYmULdSLRZGk-6GKUtaBZcgQNwel"),
            "Chill Satellite": ("artist", "UCrPLFBWdOroD57bkqPbZJog"),
            "My Supermix": ("mix", "RDTMAK5uy_supermix0000000000000000000000"),
            "Two Steps From Hell Radio": ("mix", "RDEMtwosteps0000000000"),
            "Chill Hits": ("playlist", "RDCLAK5uy_chillhits000000000000000000"),
            "The Daily Show": ("podcast", "MPSPPLtestpodcast00000000000000000000"),
            "Episode 42: Keys": ("episode", "ep42videoid"),
            "Saved Artist": ("artist", "UCsavedartist00000000000"),
            "Daily Mix 1": ("mix", "RDAMPLsomemix000000000000"),
        }
        self.assertEqual({title: (item["type"], item["id"]) for title, item in items.items()}, expected)

    def test_tile_details(self):
        items = by_title(extract(fx.full_home())["items"])
        self.assertEqual(items["Gravity"]["subtitle"], "Song • yetep")
        self.assertTrue(items["Gravity"]["pinned"])
        self.assertTrue(items["Chill Satellite"]["pinned"])
        self.assertFalse(items["Sentiment"]["pinned"])
        self.assertEqual(len(items["Sentiment"]["thumbnails"]), 2)
        # The artist tile keeps its own play button: YouTube Music's artist radio.
        self.assertEqual(items["Chill Satellite"]["playlistId"], "RDEMrPLFBWdOroD57bkqPbZJog")
        self.assertEqual(items["Chill Satellite"]["params"], "wAEB")
        # A supermix is a watch endpoint seeded by a song.
        self.assertEqual(items["My Supermix"]["videoId"], "bR5l0hJDnX8")
        self.assertEqual(items["Saved Artist"]["playlistId"], "")

    def test_a_localised_title_is_found_by_pins_or_the_account_header(self):
        shelf = fx.speed_dial_shelf(title="Titre localisé (placeholder)")
        self.assertEqual(sd.speed_dial_signals(shelf), ["pins"])
        self.assertEqual(sd.speed_dial_signals(shelf, ACCOUNT), ["pins", "account_name"])
        self.assertTrue(extract(fx.home([fx.quick_picks(), shelf]))["found"])

    def test_the_position_does_not_matter(self):
        for position in (0, 3, 5):
            shelf = extract(fx.mobile_home_with_speed_dial(position=position), ACCOUNT)
            self.assertEqual((shelf["found"], shelf["index"]), (True, position))
            self.assertEqual(shelf["signals"], ["title", "pins", "account_name"])
            self.assertEqual(len(shelf["items"]), len(fx.speed_dial_tiles()))

    def test_generic_shelves_are_never_taken(self):
        for account in (None, ACCOUNT):
            self.assertFalse(extract(fx.mobile_home_without_speed_dial(), account)["found"])
        response = fx.home([fx.quick_picks(), fx.plain_shelf("More from Chill Satellite", avatar=True, strapline="SIMILAR TO"),
                            fx.plain_shelf("Recommended albums"), fx.holiday_shelf(per_column="3", avatar=True),
                            fx.generic_grid("Top 100 songs"), fx.generic_grid("Popular right now", strapline="Trending")])
        self.assertEqual(extract(response, ACCOUNT)["found"], False)

    def test_a_title_alone_is_not_enough(self):
        bare = fx.speed_dial_shelf(avatar=False, strapline=False)
        for entry in bare["musicCarouselShelfRenderer"]["contents"]:
            entry["musicTwoRowItemRenderer"]["menu"] = fx.pin_menu(None)
        self.assertEqual(sd.speed_dial_signals(bare, ACCOUNT), [])
        with_picture = fx.speed_dial_shelf(strapline=False)
        for entry in with_picture["musicCarouselShelfRenderer"]["contents"]:
            entry["musicTwoRowItemRenderer"]["menu"] = fx.pin_menu(None)
        self.assertEqual(sd.speed_dial_signals(with_picture), ["title", "avatar"])

    def test_listen_again_and_quick_picks_are_refused_even_with_pins(self):
        self.assertEqual(sd.speed_dial_signals(fx.listen_again_shelf(per_column="3"), ACCOUNT), [])
        self.assertEqual(sd.speed_dial_signals(fx.listen_again_shelf(), ACCOUNT), [])
        quick = fx.speed_dial_shelf(title="Quick picks")
        self.assertEqual(sd.speed_dial_signals(quick, ACCOUNT), [])
        self.assertEqual(sd.speed_dial_signals(fx.web_quick_picks(), ACCOUNT), [])

    def test_the_layout_must_be_speed_dial_own(self):
        # One tile per column (as the web client's shelves are) never qualifies, even pinned and account-headed.
        self.assertEqual(sd.speed_dial_signals(fx.speed_dial_shelf(per_column="1"), ACCOUNT), [])
        grid = {"gridRenderer": {"header": {"gridHeaderRenderer": {"title": {"runs": [{"text": "Titre localisé"}]}}},
                                 "items": fx.speed_dial_tiles()}}
        shelf = extract(fx.home([fx.quick_picks(), grid]))
        self.assertEqual((shelf["found"], shelf["kind"], shelf["signals"]), (True, "gridRenderer", ["pins"]))
        self.assertEqual(len(shelf["items"]), len(fx.speed_dial_tiles()))

    def test_the_shelf_with_most_signals_wins(self):
        weaker = fx.speed_dial_shelf(title="Something else", avatar=False, strapline=False)
        stronger = fx.speed_dial_shelf()
        stronger["musicCarouselShelfRenderer"]["contents"] = stronger["musicCarouselShelfRenderer"]["contents"][:3]
        shelf = extract(fx.home([weaker, stronger]))
        self.assertEqual(shelf["index"], 1)
        self.assertEqual(len(shelf["items"]), 3)

    def test_other_wrappers_are_walked(self):
        response = {"contents": {"elementRenderer": {"newElement": {"type": {"componentType": {"model": {
            "sections": [fx.quick_picks(), fx.speed_dial_shelf()]}}}}}}}
        self.assertTrue(extract(response)["found"])

    def test_cap_duplicates_and_broken_tiles(self):
        tiles = fx.speed_dial_tiles() * 4
        tiles.insert(0, {"musicTwoRowItemRenderer": {"title": {"runs": [{"text": "No endpoint"}]}, "menu": fx.pin_menu(False)}})
        many = [fx.tile(f"Album {index}", ["Album", "X"], fx.browse(f"MPREb_cap{index:05d}", fx.ALBUM), seed=str(index)) for index in range(40)]
        shelf = extract(fx.home([fx.speed_dial_shelf(tiles + many)]))
        ids = [(item["type"], item["id"]) for item in shelf["items"]]
        self.assertEqual(len(ids), sd.MAX_ITEMS)
        self.assertEqual(len(set(ids)), len(ids))
        self.assertNotIn("No endpoint", [item["title"] for item in shelf["items"]])

    def test_signed_in_answer_is_read_from_the_response_context(self):
        self.assertTrue(sd.logged_in(fx.mobile_home([])))
        self.assertFalse(sd.logged_in(fx.mobile_home([], logged_in="0")))
        self.assertIsNone(sd.logged_in(fx.mobile_home([], logged_in=None)))
        self.assertIsNone(sd.logged_in(fx.home([])))

    def test_garbage_is_harmless(self):
        for value in (None, {}, [], "x", {"contents": None}, fx.home([])):
            self.assertFalse(extract(value)["found"])
            self.assertIsNone(sd.logged_in(value))
        self.assertIsNone(sd.parse_tile(None))
        self.assertEqual(sd.queue_request(None), {"mode": "none"})
        self.assertEqual(sd.history_items(None), ([], {"tracks": 0, "album": 0, "song": 0, "episode": 0, "artist": 0}))


class HistoryTests(unittest.TestCase):
    def test_most_recent_distinct_albums_songs_and_episodes(self):
        items, counts = sd.history_items(fx.history_tracks())
        self.assertEqual([(item["type"], item["id"]) for item in items], [
            ("album", "MPREb_hist0000001"),
            ("song", "hist0000003"),                  # a music video without an album
            ("episode", "hist0000004"),
            ("album", "MPREb_hist0000002"),
            ("album", "MPREb_hist0000003"),
        ])
        # No picture of the artist itself: no artist tile, never one with an album's cover.
        self.assertEqual(counts, {"tracks": 8, "album": 3, "song": 1, "episode": 1, "artist": 0})
        album, song, episode = items[0], items[1], items[2]
        self.assertEqual((album["title"], album["subtitle"], album["browseId"]), ("Sentiment", "Album • Chill Satellite", "MPREb_hist0000001"))
        self.assertEqual((song["videoId"], song["subtitle"]), ("hist0000003", "Song • yetep"))
        self.assertEqual((episode["videoId"], episode["subtitle"]), ("hist0000004", "Episode • The Daily Show"))
        self.assertFalse(any(item["pinned"] for item in items))

    def test_an_artist_with_three_entries_is_a_candidate(self):
        self.assertEqual(sd.history_artist_candidates(fx.history_tracks()),
                         [{"id": "UCchillsatellite000000000", "name": "Chill Satellite"}])
        self.assertEqual(sd.history_artist_candidates(None), [])

    def test_no_artist_tile_when_it_would_sit_beside_its_own_albums(self):
        # Three of five tiles are the band's: every free place touches one of them.
        pictures = {"UCchillsatellite000000000": fx.artist_picture("chill")}
        items, counts = sd.history_items(fx.history_tracks(), artist_images=pictures)
        self.assertEqual(counts["artist"], 0)
        self.assertNotIn("artist", [item["type"] for item in items])

    def test_an_artist_tile_has_its_own_picture_and_never_sits_beside_its_albums(self):
        tracks = fx.spread_history_tracks()
        pictures = {fx.BAND[1]: fx.artist_picture("band")}
        items, counts = sd.history_items(tracks, artist_images=pictures)
        self.assertEqual(counts["artist"], 1)
        kinds = [(item["type"], item["id"]) for item in items]
        position = kinds.index(("artist", fx.BAND[1]))
        self.assertEqual(position, 2)
        artist = items[position]
        self.assertTrue(artist["thumbnails"][-1]["url"].startswith("https://lh3.googleusercontent.com/artist-band="))
        band_positions = [index for index, item in enumerate(items) if item["subtitle"].endswith(fx.BAND[0]) and item["type"] != "artist"]
        for neighbour in (position - 1, position + 1, position - 3, position + 3):
            self.assertNotIn(neighbour, band_positions)
        # No tile shows the same picture as another.
        bases = [sd._image_base(item["thumbnails"][-1]["url"]) for item in items]
        self.assertEqual(len(bases), len(set(bases)))

    def test_an_artist_picture_that_is_an_album_cover_gives_no_tile(self):
        tracks = fx.spread_history_tracks()
        cover = tracks[0]["thumbnails"]
        items, counts = sd.history_items(tracks, artist_images={fx.BAND[1]: cover})
        self.assertEqual(counts["artist"], 0)

    def test_sign_in_failures_are_recognised(self):
        for text in ("Server returned HTTP 401: Unauthorized.", "Server returned HTTP 403: Forbidden.",
                     "Please provide authentication before using this function", "You must be signed in"):
            self.assertTrue(sd.is_auth_failure(Exception(text)), text)
        for text in ("Server returned HTTP 400: Bad Request.", "offline", "Unable to find 'contents'"):
            self.assertFalse(sd.is_auth_failure(Exception(text)), text)

    def test_tiles_get_a_larger_picture(self):
        items, _ = sd.history_items(fx.history_tracks())
        self.assertEqual(items[0]["thumbnails"][-1], {"url": "https://lh3.googleusercontent.com/hhist0000001=w544-h544-l90-rj",
                                                      "width": 544, "height": 544})
        other = sd.history_items([dict(fx.history_track("v0000000001", "Song", [("A", "UCa")]),
                                       thumbnails=[{"url": "https://i.ytimg.com/vi/x/sddefault.jpg", "width": 640, "height": 480}])])[0]
        self.assertEqual(len(other[0]["thumbnails"]), 1)

    def test_every_history_item_routes_to_playback(self):
        song = next(item for item in sd.history_items(fx.history_tracks())[0] if item["type"] == "song")
        self.assertEqual(sd.queue_request(song)["playlistId"], "RDAMVMhist0000003")
        items, _ = sd.history_items(fx.spread_history_tracks(), artist_images={fx.BAND[1]: fx.artist_picture("band")})
        artist = next(item for item in items if item["type"] == "artist")
        self.assertEqual(sd.queue_request(artist), {"mode": "artist", "channelId": fx.BAND[1]})

    def test_capped(self):
        tracks = [fx.history_track(f"cap{index:08d}", f"Song {index}", [("A", "")], (f"Album {index}", f"MPREb_cap{index:05d}"))
                  for index in range(60)]
        self.assertEqual(len(sd.history_items(tracks)[0]), sd.MAX_ITEMS)


class RoutingTests(unittest.TestCase):
    def setUp(self):
        self.items = by_title(extract(fx.full_home())["items"])

    def test_song_starts_its_radio(self):
        self.assertEqual(sd.queue_request(self.items["Gravity"]),
                         {"mode": "watch", "videoId": "EludZd6lfts", "playlistId": "RDAMVMEludZd6lfts", "radio": False, "shuffle": False})

    def test_mix_and_station_play_their_radio_queue(self):
        self.assertEqual(sd.queue_request(self.items["My Supermix"]),
                         {"mode": "watch", "videoId": "bR5l0hJDnX8", "playlistId": "RDTMAK5uy_supermix0000000000000000000000", "radio": False, "shuffle": False})
        self.assertEqual(sd.queue_request(self.items["Two Steps From Hell Radio"])["playlistId"], "RDEMtwosteps0000000000")
        self.assertEqual(sd.queue_request(self.items["Daily Mix 1"])["playlistId"], "RDAMPLsomemix000000000000")

    def test_artist_follows_the_tile_play_button_else_artist_radio(self):
        self.assertEqual(sd.queue_request(self.items["Chill Satellite"]),
                         {"mode": "watch", "videoId": "", "playlistId": "RDEMrPLFBWdOroD57bkqPbZJog", "radio": True, "shuffle": False})
        self.assertEqual(sd.queue_request(self.items["Saved Artist"]), {"mode": "artist", "channelId": "UCsavedartist00000000000"})
        shuffled = dict(self.items["Saved Artist"], playlistId="RDAOshuffle", params="wAEB8gECKAE%3D")
        self.assertTrue(sd.queue_request(shuffled)["shuffle"])

    def test_containers_are_left_to_the_frontend(self):
        for title in ("Sentiment", "Late Night Drive", "Chill Hits", "The Daily Show", "Episode 42: Keys"):
            self.assertEqual(sd.queue_request(self.items[title]), {"mode": "none"}, title)


class FakeClient:
    """The mobile home answers `response` (sent inside as_mobile), get_history answers `history`."""

    def __init__(self, log, response=None, fail=False, artist=None, history=None, history_fail=False):
        self.context = {"context": {"client": {"clientName": "WEB_REMIX", "clientVersion": "1.0"}}}
        self.log = log
        self.response = fx.mobile_home_with_speed_dial(position=0) if response is None else response
        self.fail = fail
        self.artist = artist
        self.history = [] if history is None else history
        self.history_fail = history_fail

    def _send_request(self, endpoint, body, additionalParams=""):
        self.log.append(("send", endpoint, dict(body), self.context["context"]["client"]["clientName"]))
        if self.fail:
            raise RuntimeError("Server returned HTTP 400: Bad Request.\nRequest contains an invalid argument.")
        return copy.deepcopy(self.response)

    def get_history(self):
        self.log.append(("history", self.context["context"]["client"]["clientName"]))
        if self.history_fail:
            raise RuntimeError("offline")
        return copy.deepcopy(self.history)

    def get_watch_playlist(self, videoId=None, playlistId=None, limit=25, radio=False, shuffle=False):
        self.log.append(("watch", videoId, playlistId, radio, shuffle))
        if playlistId == "RDEMempty":
            return {"tracks": [], "playlistId": playlistId}
        seed = videoId or "first0000001"
        return {"playlistId": playlistId, "tracks": [
            {"videoId": seed, "title": "Seed", "length": "3:05", "artists": [{"name": "yetep", "id": "UC1"}],
             "album": {"name": "Gravity", "id": "MPRE1"}, "thumbnail": [{"url": "https://i.ytimg.com/vi/x/sddefault.jpg", "width": 640, "height": 480}]},
            {"videoId": "next0000002", "title": "Next", "length": "4:00", "artists": [{"name": "Other", "id": "UC2"}], "thumbnail": []},
        ]}

    @__import__("contextlib").contextmanager
    def as_mobile(self):
        saved = dict(self.context["context"]["client"])
        self.context["context"]["client"]["clientName"] = "ANDROID_MUSIC"
        try:
            yield None
        finally:
            self.context["context"]["client"] = saved

    def get_artist(self, channelId):
        self.log.append(("artist", channelId))
        return self.artist if self.artist is not None else {"radioId": "RDEMsaved", "shuffleId": "RDAOsaved", "songs": {"results": []}}


class ServiceTests(unittest.TestCase):
    def make_service(self, signed_in=True, **client_options):
        import tempfile
        work = tempfile.mkdtemp(prefix="mix-speed-dial-test-")
        self.addCleanup(__import__("shutil").rmtree, work, True)
        self.lines = []
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), self.lines.append)
        if signed_in:
            # A stand-in: the service only checks that some auth is stored.
            service.settings["auth"] = {"placeholder": "not-a-credential"}
        log = []
        service._independent_client_for_request = lambda authenticated=None: FakeClient(log, **client_options)
        return service, log

    def test_signed_out_answers_empty_without_a_request(self):
        service, log = self.make_service(signed_in=False)
        self.assertEqual(service.get_speed_dial(), {"items": [], "reason": "signed_out", "title": "", "source": "", "fetchedAt": 0})
        self.assertEqual(log, [])

    def test_items_are_shaped_for_the_interface(self):
        service, log = self.make_service()
        result = service.get_speed_dial()
        self.assertEqual(log[0][:2], ("send", "browse"))
        self.assertEqual((log[0][2]["browseId"], log[0][3]), ("FEmusic_home", "ANDROID_MUSIC"))
        self.assertEqual(result["source"], "speed_dial")
        self.assertEqual(result["reason"], "")
        self.assertEqual(result["title"], "Speed dial")
        items = by_title(result["items"])
        album = items["Sentiment"]
        self.assertEqual(album["thumbnail"], "https://lh3.googleusercontent.com/album=w544-h544-l90-rj")
        self.assertTrue(album["images"] and album["images"][0]["url"].startswith("https://lh3.googleusercontent.com/album="))
        self.assertTrue(items["Chill Satellite"]["round"])
        self.assertFalse(album["round"])
        episode = items["Episode 42: Keys"]["track"]
        self.assertEqual((episode["videoId"], episode["isPodcast"], episode["sourceKey"], episode["type"]),
                         ("ep42videoid", True, "youtubeMusic", "track"))
        self.assertNotIn("track", album)

    def test_cached_for_thirty_minutes_and_refreshed_on_demand(self):
        service, log = self.make_service()
        service.get_speed_dial()
        service.get_speed_dial()
        self.assertEqual(len(log), 1)
        service.get_speed_dial(refresh=True)
        self.assertEqual(len(log), 2)
        # A restart reads the disk copy while it is fresh.
        service._cache.clear()
        service.get_speed_dial()
        self.assertEqual(len(log), 2)
        real_monotonic, real_time = ytmusic_service.time.monotonic, ytmusic_service.time.time
        with mock.patch.object(ytmusic_service.time, "monotonic", lambda: real_monotonic() + 1801), \
                mock.patch.object(ytmusic_service.time, "time", lambda: real_time() + 1801):
            service.get_speed_dial()
        self.assertEqual(len(log), 3)
        self.assertEqual(service.SPEED_DIAL_TTL, 1800.0)

    def test_max_age_fetches_again_once_the_answer_is_older(self):
        service, log = self.make_service()
        service.get_speed_dial(max_age=300)
        self.assertEqual(len(log), 1)
        service.get_speed_dial(max_age=300)
        self.assertEqual(len(log), 1)
        real_monotonic, real_time = ytmusic_service.time.monotonic, ytmusic_service.time.time
        with mock.patch.object(ytmusic_service.time, "monotonic", lambda: real_monotonic() + 301), \
                mock.patch.object(ytmusic_service.time, "time", lambda: real_time() + 301):
            service.get_speed_dial()  # the 30-minute default still holds it
            self.assertEqual(len(log), 1)
            service.get_speed_dial(max_age=300)
            self.assertEqual(len(log), 2)

    def test_max_age_is_clamped_to_one_minute_and_thirty(self):
        service, _ = self.make_service()
        self.assertEqual(service._speed_dial_max_age(5), 60.0)
        self.assertEqual(service._speed_dial_max_age(10_000), 1800.0)
        self.assertEqual(service._speed_dial_max_age(0), 1800.0)
        self.assertEqual(service._speed_dial_max_age("bad"), 1800.0)
        self.assertEqual(service._speed_dial_max_age(float("nan")), 1800.0)
        self.assertEqual(service._speed_dial_max_age(180), 180.0)

    def test_signing_out_or_clearing_drops_the_cache(self):
        service, log = self.make_service()
        service.get_speed_dial()
        service.clear_cache()
        service.get_speed_dial()
        self.assertEqual(len(log), 2)

    def test_missing_shelf_and_empty_history_answers_empty_with_a_reason(self):
        service, log = self.make_service(response=fx.mobile_home_without_speed_dial())
        result = service.get_speed_dial()
        self.assertEqual((result["items"], result["reason"], result["source"]), ([], "missing", ""))

    def test_every_source_failing_answers_empty_and_is_not_cached(self):
        service, log = self.make_service(fail=True, history_fail=True)
        result = service.get_speed_dial()
        self.assertEqual((result["items"], result["reason"]), ([], "error"))
        service.get_speed_dial()
        self.assertEqual(sum(1 for entry in log if entry[0] == "send"), 2)

    def test_song_queue_is_its_radio_with_the_song_first(self):
        service, log = self.make_service()
        song = by_title(service.get_speed_dial()["items"])["Gravity"]
        queue = service.get_speed_dial_queue(song)
        self.assertEqual(log[-1], ("watch", "EludZd6lfts", "RDAMVMEludZd6lfts", False, False))
        self.assertEqual([track["videoId"] for track in queue["tracks"]], ["EludZd6lfts", "next0000002"])
        self.assertEqual(queue["tracks"][0]["duration_ms"], 185000)
        self.assertEqual(queue["tracks"][0]["type"], "track")
        self.assertEqual(queue["mode"], "radio")

    def test_artist_without_a_play_button_uses_artist_radio_then_top_songs(self):
        service, log = self.make_service()
        artist = by_title(service.get_speed_dial()["items"])["Saved Artist"]
        service.get_speed_dial_queue(artist)
        self.assertEqual(log[-2:], [("artist", "UCsavedartist00000000000"), ("watch", None, "RDEMsaved", False, False)])

        service, log = self.make_service(artist={"radioId": "RDEMempty", "songs": {"results": [
            {"videoId": "top0000001", "title": "Top song", "artists": [{"name": "Saved Artist", "id": "UCsaved"}]}]}})
        queue = service.get_speed_dial_queue(artist)
        self.assertEqual(queue["mode"], "top")
        self.assertEqual([track["videoId"] for track in queue["tracks"]], ["top0000001"])

    def test_tracks_that_failed_before_are_left_out(self):
        service, log = self.make_service()
        service._unavailable["next0000002"] = {"reason": "private", "until": ytmusic_service.time.time() + 3600}
        song = by_title(service.get_speed_dial()["items"])["Gravity"]
        self.assertEqual([track["videoId"] for track in service.get_speed_dial_queue(song)["tracks"]], ["EludZd6lfts"])

    def test_containers_are_refused(self):
        service, log = self.make_service()
        album = by_title(service.get_speed_dial()["items"])["Sentiment"]
        with self.assertRaises(RuntimeError):
            service.get_speed_dial_queue(album)


class SummaryTests(unittest.TestCase):
    def test_structure_is_described(self):
        summary = sd.summarize_home(fx.web_home_listen_again())  # a structure line is logged when no Speed dial is found
        self.assertEqual((summary["wrapper"], summary["rows"], summary["continuation"]), ("singleColumnBrowseResultsRenderer", 4, False))
        quick, listen = summary["shelves"][0], summary["shelves"][1]
        self.assertEqual(quick, {"renderer": "musicCarouselShelfRenderer", "header": ["title", "strapline", "title=quick_picks"],
                                 "perColumn": 4, "items": 8, "itemTypes": {"musicResponsiveListItemRenderer": 8}, "pins": 0})
        self.assertEqual(listen["header"], ["title", "strapline", "avatar", "title=listen_again"])
        self.assertEqual((listen["perColumn"], listen["items"], listen["itemTypes"], listen["pins"]),
                         (2, 6, {"musicTwoRowItemRenderer": 6}, 6))
        self.assertEqual(summary["shelves"][2]["header"], ["title"])

    def test_summary_carries_no_titles_ids_or_thumbnails(self):
        for response in (fx.full_home(), fx.web_home_listen_again(), fx.mobile_home_without_speed_dial()):
            line = sd.format_summary(sd.summarize_home(response))
            self.assertIn("musicCarouselShelfRenderer", line)
            leaves = fx.text_leaves(response)
            self.assertTrue(leaves)
            for leaf in leaves:
                self.assertNotIn(leaf, line)
            self.assertNotIn("googleusercontent", line)

    def test_odd_shapes_are_summarised_without_failing(self):
        response = fx.home([{"musicTastebuilderShelfRenderer": {"primaryText": {"runs": [{"text": "Private words"}]}}}, None, "x"])
        line = sd.format_summary(sd.summarize_home(response))
        self.assertIn("musicTastebuilderShelfRenderer", line)
        self.assertNotIn("Private words", line)
        self.assertEqual(sd.summarize_home(None)["rows"], 0)


class ServiceSourceTests(unittest.TestCase):
    """The service's sources (speed dial, history, cached) and their log lines."""

    make_service = ServiceTests.make_service

    def log_text(self):
        return "\n".join(self.lines)

    def outcome(self):
        return [line for line in self.lines if "speed dial: source=" in line or "speed dial unavailable" in line]

    def assert_private_data_absent(self, *values):
        text = self.log_text()
        leaves = []
        for value in values:
            leaves.extend(fx.text_leaves(value) if not isinstance(value, list) else
                          [leaf for track in value if isinstance(track, dict) for leaf in fx.text_leaves({"t": [
                              {"text": track.get("title") or ""}, {"videoId": track.get("videoId") or ""},
                              *[{"text": artist.get("name") or "", "browseId": artist.get("id") or ""} for artist in track.get("artists") or []],
                              {"text": (track.get("album") or {}).get("name") or "", "browseId": (track.get("album") or {}).get("id") or ""}]})])
        for leaf in leaves:
            if leaf in ("YouTube Music", "Speed dial"):
                continue  # every log line's prefix, and the fixed shelf name key
            self.assertNotIn(leaf, text)
        self.assertNotIn("googleusercontent", text)
        self.assertNotIn("not-a-credential", text)
        self.assertNotIn("Test User", text)

    def test_the_real_speed_dial_is_served_and_logged(self):
        service, log = self.make_service(response=fx.mobile_home_with_speed_dial(position=3))
        service.settings["profile"] = {"accountName": "Test User", "accountPhotoUrl": ""}
        result = service.get_speed_dial()
        self.assertEqual((result["source"], result["reason"], len(result["items"])), ("speed_dial", "", 11))
        self.assertEqual([entry[0] for entry in log], ["send"])  # no history request when the shelf is there
        line = self.outcome()[0]
        self.assertIn("speed dial: source=speed_dial, items=11 (refresh=no, max_age=1800s); mobile home: client=ANDROID_MUSIC (cookie), "
                      "logged_in=yes, shelves=6, pages=0, speed dial shelf=#3 musicCarouselShelfRenderer perColumn=3 tiles=11 "
                      "signals=title,pins,account_name, playable=11; saved as the last good dial", line)
        self.assert_private_data_absent(fx.mobile_home_with_speed_dial(position=3))

    def test_the_history_is_used_when_the_mobile_home_has_no_speed_dial(self):
        service, log = self.make_service(response=fx.mobile_home_without_speed_dial(), history=fx.history_tracks())
        result = service.get_speed_dial()
        self.assertEqual((result["source"], result["title"], len(result["items"])), ("history", "", 5))
        self.assertEqual(result["items"][0]["thumbnail"], "https://lh3.googleusercontent.com/hhist0000001=w544-h544-l90-rj")
        self.assertEqual(result["items"][2]["track"]["videoId"], "hist0000004")
        # The band's own picture is looked up once (the fake answers none: no artist tile).
        self.assertEqual([entry[0] for entry in log], ["send", "history", "artist"])
        self.assertEqual(log[1][1], "WEB_REMIX")  # cookie auth reads the history with the web client
        line = self.outcome()[0]
        self.assertIn("speed dial: source=history, items=5", line)
        self.assertIn("speed dial shelf=none", line)
        self.assertIn("history: tracks=8, albums=3, songs=1, episodes=1, artists=0; saved as the last good dial", line)
        self.assertIn("mobile home structure (no Speed dial shelf):", self.log_text())
        self.assert_private_data_absent(fx.mobile_home_without_speed_dial(), fx.history_tracks())

    def test_a_failed_or_signed_out_mobile_answer_falls_back_to_the_history(self):
        service, log = self.make_service(fail=True, history=fx.history_tracks())
        self.assertEqual(service.get_speed_dial()["source"], "history")
        self.assertIn("mobile home request failed (RuntimeError: Server returned HTTP 400: Bad Request.)", self.outcome()[-1])
        self.assertNotIn("invalid argument", self.log_text())
        anonymous = fx.mobile_home([fx.speed_dial_shelf()], logged_in="0")
        service, log = self.make_service(response=anonymous, history=fx.history_tracks())
        self.assertEqual(service.get_speed_dial()["source"], "history")
        self.assertIn("logged_in=no, shelves=1, pages=0, answered signed out (not used)", self.outcome()[-1])

    def test_quick_picks_charts_and_seasonal_shelves_are_never_shown(self):
        service, log = self.make_service(response=fx.mobile_home_without_speed_dial())
        result = service.get_speed_dial()
        self.assertEqual(result["items"], [])
        self.assertIn("source=none, items=0", self.outcome()[-1])
        self.assertIn("nothing generic is shown", self.outcome()[-1])

    def test_the_last_good_dial_is_kept_when_nothing_answers(self):
        service, log = self.make_service()
        good = service.get_speed_dial()
        service, log = self.make_service(fail=True, history_fail=True)
        service.speed_dial_last_good_path = self.last_good_path(good, service)
        kept = service.get_speed_dial()
        self.assertEqual((kept["source"], kept["reason"]), ("cached", ""))
        self.assertEqual([item["id"] for item in kept["items"]], [item["id"] for item in good["items"]])
        line = self.outcome()[-1]
        self.assertIn("speed dial: source=cached, items=11", line)
        self.assertIn("mobile home request failed", line)
        self.assertIn("history unavailable (RuntimeError)", line)
        self.assertIn("kept the last good dial (from speed_dial, age=", line)

    def test_a_recent_real_speed_dial_is_not_replaced_by_the_history(self):
        service, log = self.make_service()
        good = service.get_speed_dial()
        service, log = self.make_service(response=fx.mobile_home_without_speed_dial(), history=fx.history_tracks())
        service.speed_dial_last_good_path = self.last_good_path(good, service)
        self.assertEqual(service.get_speed_dial()["source"], "cached")
        self.assertIn("the real Speed dial is recent, so the history does not replace it", self.outcome()[-1])
        real_time = ytmusic_service.time.time
        with mock.patch.object(ytmusic_service.time, "time", lambda: real_time() + service.SPEED_DIAL_REAL_KEEP + 60):
            self.assertEqual(service.get_speed_dial(refresh=True)["source"], "history")

    def last_good_path(self, good, service):
        import json, os, tempfile
        folder = tempfile.mkdtemp(prefix="mix-speed-dial-last-good-")
        self.addCleanup(__import__("shutil").rmtree, folder, True)
        path = os.path.join(folder, "last-good.json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump({"items": good["items"], "title": good["title"], "source": good["source"], "savedAt": ytmusic_service.time.time()}, handle)
        return path

    def test_mobile_requests_get_a_short_timeout(self):
        calls = []

        class Session:
            def __init__(self):
                self.request = __import__("functools").partial(self.real, timeout=30)

            def real(self, *args, **kwargs):
                calls.append(kwargs.get("timeout"))

        client = type("C", (), {})()
        client._session = Session()
        original = client._session.request
        with ytmusic_service.YouTubeMusicService._request_timeout(client, 8.0):
            client._session.request("POST", "u")
        client._session.request("POST", "u")
        self.assertEqual(calls, [8.0, 30])
        self.assertIs(client._session.request, original)
        with ytmusic_service.YouTubeMusicService._request_timeout(object(), 8.0):
            pass  # a client without a session is left alone

    def test_signed_out_and_errors_are_logged(self):
        service, log = self.make_service(signed_in=False)
        service.get_speed_dial()
        self.assertIn("speed dial: called; not signed in", self.log_text())
        service, log = self.make_service(fail=True, history_fail=True)
        service.get_speed_dial()
        self.assertIn("speed dial unavailable: source=none, items=0 (refresh=no, max_age=1800s; reason=error, not cached: "
                      "mobile home request failed", self.log_text())

    def test_oauth_says_so(self):
        service, log = self.make_service()
        service.settings["oauth"] = True
        service.get_speed_dial()
        self.assertIn("client=ANDROID_MUSIC (oauth)", self.log_text())

    def test_cache_hits_are_logged_once(self):
        service, log = self.make_service()
        service.get_speed_dial()
        service.get_speed_dial()
        service.get_speed_dial()
        self.assertEqual(len(log), 1)
        cached = [line for line in self.lines if "served from the cache (max_age=1800s)" in line]
        self.assertEqual(len(cached), 1)
        self.assertIn("source=speed_dial, items=11", cached[0])
        self.assertEqual(len(self.outcome()), 1)

    def test_no_generic_fallback_remains_in_the_code(self):
        for name in ("select_rows", "select_grid", "quick_picks_score", "listen_again_score", "parse_list_row"):
            self.assertFalse(hasattr(sd, name), name)
        self.assertFalse(hasattr(ytmusic_service.YouTubeMusicService, "_speed_dial_from_library"))
        self.assertEqual(sd.SOURCES, ("speed_dial", "history", "cached"))

    def test_frontend_notes_reach_the_log(self):
        # report_diagnostic_event writes the panel's speedDial notes to NowPlaying.log as "[speed-dial] …".
        backend = (ROOT / "mix_backend.py").read_text(encoding="utf-8")
        start = backend.index("    async def report_diagnostic_event(")
        body = backend[start:backend.index("\n    def ", start)]
        self.assertIn('== "speedDial"', body)
        self.assertIn('self._log(f"[speed-dial] ', body)

    def test_old_cached_answers_are_not_reused(self):
        self.assertEqual(ytmusic_service.YouTubeMusicService.SPEED_DIAL_CACHE_KEY, "speeddial:v5")


if __name__ == "__main__":
    unittest.main()
