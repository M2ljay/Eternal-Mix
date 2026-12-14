"""Release days (Core's Canon Events, docs/eternal/CORE-EVENTS.md): mix_releases and YouTubeMusicService.get_new_releases."""
import datetime
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import mix_releases  # noqa: E402
import ytmusic_service  # noqa: E402

TODAY = datetime.date(2026, 12, 14)
THUMB = [{"url": "https://lh3.googleusercontent.com/a=w60", "width": 60, "height": 60},
         {"url": "https://lh3.googleusercontent.com/a=w544", "width": 544, "height": 544}]


def page(*albums, singles=()):
    return {
        "albums": {"results": [{"title": t, "year": y, "browseId": b, "thumbnails": THUMB} for t, y, b in albums]},
        "singles": {"results": [{"title": t, "year": y, "browseId": b, "type": "Single", "thumbnails": THUMB} for t, y, b in singles]},
    }


class ParsingTests(unittest.TestCase):
    def test_reads_albums_and_singles_with_their_year_and_best_art_first(self):
        found = mix_releases.releases_from_artist("Artist", page(("LP", "2026", "MPREb_lp"), singles=[("One", "2025", "MPREb_one")]))
        self.assertEqual([r["key"] for r in found], ["album:MPREb_lp", "album:MPREb_one"])
        self.assertEqual(found[0]["year"], 2026)
        self.assertEqual(found[0]["images"][0]["width"], 544)

    def test_drops_entries_without_a_title_or_a_usable_id(self):
        found = mix_releases.releases_from_artist("A", page(("", "2026", "MPREb_x"), ("Bad", "2026", "has space"), ("Ok", "", "MPREb_ok")))
        self.assertEqual([r["key"] for r in found], ["album:MPREb_ok"])
        self.assertEqual(mix_releases.releases_from_artist("A", None), [])

    def test_followed_artists_check_the_massive_ones_first_and_dedupe(self):
        subs = [{"browseId": "UCa", "artist": "Someone"}, {"browseId": "UCd", "artist": "Drake"},
                {"browseId": "UCu", "artist": "Lil Uzi Vert"}, {"browseId": "UCa", "artist": "Again"},
                {"browseId": "notachannel", "artist": "X"}, "junk"]
        self.assertEqual(mix_releases.followed_artists(subs), [("UCd", "Drake"), ("UCu", "Lil Uzi Vert"), ("UCa", "Someone")])
        self.assertEqual(len(mix_releases.followed_artists([{"browseId": f"UC{i}", "artist": str(i)} for i in range(60)])),
                         mix_releases.MAX_ARTISTS)

    def test_massive_rank(self):
        self.assertEqual(mix_releases.massive_rank("Lil Uzi Vert"), 0)
        self.assertEqual(mix_releases.massive_rank("DRAKE"), 1)
        self.assertEqual(mix_releases.massive_rank("Drake Bell"), -1)


class TrackingTests(unittest.TestCase):
    def releases(self, *items):
        return [{"key": f"album:{b}", "browseId": b, "title": t, "artist": a, "year": y, "images": []} for t, a, y, b in items]

    def test_the_first_check_only_learns(self):
        state, fresh = mix_releases.track_releases(None, self.releases(("LP", "A", 2026, "MPREb_1")), TODAY)
        self.assertEqual(fresh, [])
        self.assertTrue(state["baseline"])
        self.assertEqual(mix_releases.out_now(state, TODAY), [])

    def test_a_release_seen_later_is_out_now_for_a_week(self):
        state, _ = mix_releases.track_releases(None, [], TODAY)
        state, fresh = mix_releases.track_releases(state, self.releases(("New LP", "Artist", 2026, "MPREb_2")), TODAY)
        self.assertEqual(fresh, ["album:MPREb_2"])
        tiles = mix_releases.out_now(state, TODAY)
        self.assertEqual(tiles[0]["title"], "New LP")
        self.assertEqual(tiles[0]["subtitle"], "Artist")
        self.assertTrue(tiles[0]["outNow"])
        self.assertEqual(tiles[0]["releasedOn"], "2026-12-14")
        self.assertEqual(mix_releases.out_now(state, TODAY + datetime.timedelta(days=6))[0]["releaseKey"], "album:MPREb_2")
        self.assertEqual(mix_releases.out_now(state, TODAY + datetime.timedelta(days=7)), [])

    def test_seen_once_never_fresh_again(self):
        state, _ = mix_releases.track_releases(None, [], TODAY)
        state, _ = mix_releases.track_releases(state, self.releases(("LP", "A", 2026, "MPREb_3")), TODAY)
        _, fresh = mix_releases.track_releases(state, self.releases(("LP", "A", 2026, "MPREb_3")), TODAY)
        self.assertEqual(fresh, [])

    def test_an_old_album_surfacing_later_is_not_announced(self):
        state, _ = mix_releases.track_releases(None, [], TODAY)
        state, fresh = mix_releases.track_releases(state, self.releases(("Old", "A", 2019, "MPREb_old"), ("Last year", "A", 2025, "MPREb_ly")), TODAY)
        self.assertEqual(fresh, ["album:MPREb_ly"])

    def test_massive_artists_stay_first_until_removed(self):
        state, _ = mix_releases.track_releases(None, [], TODAY)
        state, _ = mix_releases.track_releases(state, self.releases(("Other", "Someone", 2026, "MPREb_o"), ("Drake LP", "Drake", 2026, "MPREb_d"),
                                                                    ("Uzi LP", "Lil Uzi Vert", 2026, "MPREb_u")), TODAY)
        later = TODAY + datetime.timedelta(days=30)
        self.assertEqual([t["title"] for t in mix_releases.out_now(state, TODAY)], ["Uzi LP", "Drake LP", "Other"])
        self.assertEqual([t["title"] for t in mix_releases.out_now(state, later)], ["Uzi LP", "Drake LP"])
        state = mix_releases.dismiss(state, "album:MPREb_u")
        self.assertEqual([t["title"] for t in mix_releases.out_now(state, later)], ["Drake LP"])

    def test_newest_first_among_the_rest(self):
        state, _ = mix_releases.track_releases(None, [], TODAY)
        state, _ = mix_releases.track_releases(state, self.releases(("Older", "A", 2026, "MPREb_a")), TODAY)
        state, _ = mix_releases.track_releases(state, self.releases(("Newer", "B", 2026, "MPREb_b")), TODAY + datetime.timedelta(days=2))
        self.assertEqual([t["title"] for t in mix_releases.out_now(state, TODAY + datetime.timedelta(days=2))], ["Newer", "Older"])

    def test_a_malformed_state_starts_again(self):
        self.assertEqual(mix_releases.clean_state({"v": 99}), mix_releases.empty_state())
        cleaned = mix_releases.clean_state({"v": 1, "baseline": True, "seen": {"bad key": {}, "album:MPREb_ok": {"first": 5}}, "dismissed": ["x"]})
        self.assertEqual(cleaned["seen"], {"album:MPREb_ok": {"first": ""}})
        self.assertEqual(cleaned["dismissed"], [])

    def test_dismissing_an_unknown_key_changes_nothing(self):
        state, _ = mix_releases.track_releases(None, [], TODAY)
        self.assertEqual(mix_releases.dismiss(state, "album:MPREb_nope")["dismissed"], [])
        self.assertEqual(mix_releases.dismiss(state, "../etc")["dismissed"], [])


class FakeClient:
    def __init__(self, pages, fail_artist=None):
        self.pages = pages
        self.fail_artist = fail_artist
        self.calls = []

    def get_library_subscriptions(self, limit=25, order=None):
        self.calls.append(("subscriptions", limit))
        return [{"browseId": channel, "artist": name} for channel, (name, _) in self.pages.items()]

    def get_artist(self, channelId):
        self.calls.append(("artist", channelId))
        if channelId == self.fail_artist:
            raise RuntimeError("boom")
        return self.pages[channelId][1]


class ServiceTests(unittest.TestCase):
    def make_service(self, client, signed_in=True):
        work = tempfile.mkdtemp(prefix="mix-releases-test-")
        self.addCleanup(shutil.rmtree, work, True)
        self.lines = []
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), self.lines.append)
        service._has_auth = lambda: signed_in
        service._auth_expired = lambda: False
        service._independent_client_for_request = lambda authenticated=None: client
        service._client_for_request = lambda authenticated=None: client
        return service

    def test_learns_first_then_announces_and_serves_from_the_stored_state(self):
        pages = {"UCa": ("Artist", page(("LP", "2026", "MPREb_1")))}
        client = FakeClient(pages)
        service = self.make_service(client)
        self.assertEqual(service.get_new_releases(), {"items": [], "fresh": []})
        pages["UCa"] = ("Artist", page(("LP", "2026", "MPREb_1"), ("New", "2026", "MPREb_2")))
        answer = service.get_new_releases(refresh=True)
        self.assertEqual([item["title"] for item in answer["items"]], ["New"])
        self.assertEqual(answer["fresh"], ["album:MPREb_2"])
        calls = len(client.calls)
        again = service.get_new_releases()
        self.assertEqual(len(client.calls), calls, "within six hours the stored state answers")
        self.assertEqual([item["title"] for item in again["items"]], ["New"])
        self.assertEqual(again["fresh"], [])
        self.assertTrue(any("checked 1 followed artists, 1 new today" in line for line in self.lines))
        self.assertFalse(any("New" in line or "Artist" in line for line in self.lines), "the log carries no title or artist")

    def test_one_failing_artist_page_does_not_stop_the_check(self):
        pages = {"UCa": ("A", page(("LP", "2026", "MPREb_1"))), "UCb": ("B", page())}
        service = self.make_service(FakeClient(pages, fail_artist="UCb"))
        service.get_new_releases()
        self.assertTrue(any("one artist page unavailable" in line for line in self.lines))
        state = service._releases_state()
        self.assertIn("album:MPREb_1", state["seen"])

    def test_signed_out_answers_the_stored_state_without_asking(self):
        client = FakeClient({"UCa": ("A", page(("LP", "2026", "MPREb_1")))})
        service = self.make_service(client, signed_in=False)
        self.assertEqual(service.get_new_releases(refresh=True), {"items": [], "fresh": []})
        self.assertEqual(client.calls, [])

    def test_a_failed_check_keeps_what_was_stored(self):
        pages = {"UCa": ("A", page())}
        client = FakeClient(pages)
        service = self.make_service(client)
        service.get_new_releases()
        pages["UCa"] = ("A", page(("New", "2026", "MPREb_9")))
        service.get_new_releases(refresh=True)
        with mock.patch.object(client, "get_library_subscriptions", side_effect=RuntimeError("down")):
            answer = service.get_new_releases(refresh=True)
        self.assertEqual([item["title"] for item in answer["items"]], ["New"])
        self.assertTrue(any("check failed" in line for line in self.lines))

    def test_dismiss_takes_a_release_off(self):
        pages = {"UCa": ("A", page())}
        service = self.make_service(FakeClient(pages))
        service.get_new_releases()
        pages["UCa"] = ("A", page(("New", "2026", "MPREb_9")))
        service.get_new_releases(refresh=True)
        self.assertEqual(service.dismiss_release("album:MPREb_9"), {"items": [], "fresh": []})
        self.assertEqual(service.get_new_releases()["items"], [])


if __name__ == "__main__":
    unittest.main()
