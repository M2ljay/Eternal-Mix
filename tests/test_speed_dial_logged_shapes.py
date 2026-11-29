"""Speed dial against the web home shapes from a real NowPlaying.log (none of them is the Speed
dial: 1.1.3 never takes one), the mobile home's bounded continuation, the last good dial,
pins and unexpected responses (mix_speed_dial.py, ytmusic_service.get_speed_dial)."""
import copy
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
for path in (ROOT, ROOT / "tests"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import mix_speed_dial as sd  # noqa: E402
import speed_dial_fixtures as fx  # noqa: E402
import ytmusic_service  # noqa: E402


class PagedClient:
    """The first browse answers `home`; each continuation request answers the next page;
    get_history answers `history`."""

    def __init__(self, log, home, pages=(), history=()):
        self.context = {"context": {"client": {"clientName": "WEB_REMIX", "clientVersion": "1.0"}}}
        self.log, self.home, self.pages, self.history = log, home, list(pages), list(history)

    @__import__("contextlib").contextmanager
    def as_mobile(self):
        saved = dict(self.context["context"]["client"])
        self.context["context"]["client"]["clientName"] = "ANDROID_MUSIC"
        try:
            yield None
        finally:
            self.context["context"]["client"] = saved

    def get_history(self):
        self.log.append(("history", "", {}, ""))
        return copy.deepcopy(self.history)

    def _send_request(self, endpoint, body, additionalParams=""):
        self.log.append(("send", endpoint, dict(body), additionalParams))
        if "ctoken=" in additionalParams:
            index = sum(1 for entry in self.log if "ctoken=" in entry[3]) - 1
            return copy.deepcopy(self.pages[index]) if index < len(self.pages) else fx.continuation_page([])
        return copy.deepcopy(self.home)


ACCOUNT = {"name": "Test User", "photo": "https://lh3.googleusercontent.com/avatar=s120"}


def find(response, account=None):
    return sd.find_speed_dial(sd.home_rows(response), account=account)


class SelectionTests(unittest.TestCase):
    def test_no_logged_web_shelf_is_the_speed_dial(self):
        # 1.1.0-1.1.2 picked these (an account-headed "Mixed for you", Quick picks, a Christmas
        # shelf); the web home has no Speed dial, so none of them may be taken.
        for home in (fx.logged_home_2330(), fx.logged_home_0156(), fx.logged_home_2257(),
                     fx.logged_home_holiday(), fx.logged_home_holiday_only()):
            for account in (ACCOUNT, None, {"name": "", "photo": ""}):
                self.assertFalse(find(home, account)["found"])

    def test_the_account_header_counts_only_on_speed_dial_own_layout(self):
        for label in ("SIMILAR TO", "Start radio from a song", "More from", "Holiday favorites", "Test User and friends"):
            row = fx.speed_dial_shelf(fx.speed_dial_tiles(), title="Chill Satellite", strapline=False)
            row["musicCarouselShelfRenderer"]["header"]["musicCarouselShelfBasicHeaderRenderer"].pop("thumbnail")
            row["musicCarouselShelfRenderer"]["header"]["musicCarouselShelfBasicHeaderRenderer"]["strapline"] = {"runs": [{"text": label}]}
            for entry in row["musicCarouselShelfRenderer"]["contents"]:
                entry["musicTwoRowItemRenderer"]["menu"] = fx.pin_menu(None)
            self.assertEqual(sd.speed_dial_signals(row, ACCOUNT), [], label)
        named = fx.logged_two_row_shelf("Mixed for you", strapline="test  user")
        self.assertEqual(sd.account_header_match(named, ACCOUNT), "name")
        self.assertEqual(sd.speed_dial_signals(named, ACCOUNT), [])  # one tile per column: the web layout
        named["musicCarouselShelfRenderer"]["numItemsPerColumn"] = "3"
        self.assertEqual(sd.speed_dial_signals(named, ACCOUNT), ["account_name"])
        self.assertEqual(sd.speed_dial_signals(named, None), [])

    def test_the_account_avatar_counts_without_a_name(self):
        row = fx.speed_dial_shelf(fx.speed_dial_tiles(), title="Mixed for you", per_column="1", strapline=False)
        self.assertEqual(sd.account_header_match(row, {"name": "", "photo": "https://lh3.googleusercontent.com/avatar=s240-c-k"}), "avatar")
        self.assertEqual(sd.account_header_match(row, {"name": "", "photo": "https://lh3.googleusercontent.com/someone=s240"}), "")

    def test_a_holiday_grid_with_three_per_column_and_an_avatar_is_not_speed_dial(self):
        self.assertEqual(sd.speed_dial_signals(fx.holiday_shelf(per_column="3", avatar=True), ACCOUNT), [])

    def test_continuation_token_and_rows(self):
        self.assertEqual(sd.continuation_token(fx.logged_home_2330()), "tok1")
        page = fx.continuation_page([fx.tastebuilder()], "tok2")
        self.assertEqual(sd.continuation_token(page), "tok2")
        self.assertEqual(len(sd.continuation_rows(page)), 1)
        self.assertEqual(sd.continuation_token(fx.home([])), "")


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.mkdtemp(prefix="mix-speed-dial-shapes-")
        self.addCleanup(shutil.rmtree, self.work, True)
        self.lines = []
        self.log = []

    def service(self, home, pages=(), history=()):
        service = ytmusic_service.YouTubeMusicService(self.work, str(ROOT / "vendor"), self.lines.append)
        service.settings["auth"] = {"placeholder": "not-a-credential"}
        service.settings["profile"] = {"accountName": "Test User", "accountPhotoUrl": "https://lh3.googleusercontent.com/avatar=s120"}
        service._independent_client_for_request = lambda authenticated=None: PagedClient(self.log, home, pages, history)
        return service

    def outcome(self):
        return [line for line in self.lines if "speed dial: source=" in line]

    def test_the_web_shapes_never_become_the_dial(self):
        for home in (fx.logged_home_2330(), fx.logged_home_2257(), fx.logged_home_holiday()):
            result = self.service(home).get_speed_dial(refresh=True)
            self.assertEqual((result["items"], result["reason"]), ([], "missing"))
        self.assertNotIn("Test User", "\n".join(self.lines))

    def test_one_continuation_page_is_read_before_the_history(self):
        page = fx.continuation_page([fx.speed_dial_shelf()], "tok2")
        result = self.service(fx.mobile_home([fx.web_quick_picks(), fx.tastebuilder()], token="tok1"), [page]).get_speed_dial()
        self.assertEqual(result["source"], sd.SOURCE_SPEED_DIAL)
        sent = [entry for entry in self.log if "ctoken=" in entry[3]]
        self.assertEqual([entry[3] for entry in sent], ["&ctoken=tok1&continuation=tok1"])
        self.assertIn("shelves=3, pages=1, speed dial shelf=#2", self.outcome()[-1])

    def test_at_most_one_continuation_page(self):
        empty_page = fx.continuation_page([fx.tastebuilder()], "again")
        result = self.service(fx.mobile_home([fx.web_quick_picks()], token="tok1"), [empty_page] * 5,
                              fx.history_tracks()).get_speed_dial()
        self.assertEqual(sum(1 for entry in self.log if "ctoken=" in entry[3]), sd.MAX_CONTINUATION_PAGES)
        self.assertEqual(result["source"], sd.SOURCE_HISTORY)

    def test_a_failed_continuation_keeps_the_first_page(self):
        service = self.service(fx.mobile_home([fx.web_quick_picks()], token="tok1"))
        client = PagedClient(self.log, fx.mobile_home([fx.web_quick_picks()], token="tok1"), (), fx.history_tracks())
        real = client._send_request

        def send(endpoint, body, additionalParams=""):
            if "ctoken=" in additionalParams:
                raise RuntimeError("offline")
            return real(endpoint, body, additionalParams)
        client._send_request = send
        service._independent_client_for_request = lambda authenticated=None: client
        self.assertEqual(service.get_speed_dial()["source"], sd.SOURCE_HISTORY)
        self.assertIn("mobile home continuation failed (RuntimeError: offline)", "\n".join(self.lines))

    def test_the_last_good_dial_survives_a_restart(self):
        good = self.service(fx.mobile_home_with_speed_dial()).get_speed_dial()
        later = self.service(fx.mobile_home_without_speed_dial())
        later.clear_cache()
        kept = later.get_speed_dial(refresh=True)
        self.assertEqual(kept["source"], sd.SOURCE_CACHED)
        self.assertEqual([item["id"] for item in kept["items"]], [item["id"] for item in good["items"]])
        self.assertGreater(kept["fetchedAt"], 0)
        self.assertIn("kept the last good dial (from speed_dial, age=", self.outcome()[-1])
        self.assertIn("no Speed dial shelf and no history items this time", self.outcome()[-1])

    def test_earlier_last_good_files_are_discarded(self):
        import json, os
        for name in ("youtube-music-speed-dial-last-good.json", "youtube-music-speed-dial-last-good-v2.json"):
            with open(os.path.join(self.work, name), "w", encoding="utf-8") as handle:
                json.dump({"items": [{"type": "album", "id": "MPREb_xmas", "title": "Christmas Album"}], "title": "Christmas hits",
                           "source": "speed_dial", "savedAt": 1}, handle)
        result = self.service(fx.mobile_home_without_speed_dial()).get_speed_dial()
        self.assertEqual((result["items"], result["reason"]), ([], "missing"))
        for name in ("youtube-music-speed-dial-last-good.json", "youtube-music-speed-dial-last-good-v2.json"):
            self.assertFalse(os.path.exists(os.path.join(self.work, name)))

    def test_without_a_profile_the_account_info_is_fetched_once(self):
        service = self.service(fx.mobile_home_with_speed_dial())
        service.settings["profile"] = {}
        calls = []
        service._save_settings = lambda: None

        class Client(PagedClient):
            def get_account_info(self):
                calls.append(1)
                return {"accountName": "Test User", "accountPhotoUrl": ""}
        service._independent_client_for_request = lambda authenticated=None: Client(self.log, fx.mobile_home_with_speed_dial())
        self.assertEqual(service.get_speed_dial()["source"], sd.SOURCE_SPEED_DIAL)
        self.assertIn("signals=title,pins,account_name", self.outcome()[-1])
        service.get_speed_dial(refresh=True)
        self.assertEqual(len(calls), 1)

    def test_signing_out_forgets_the_last_good_dial(self):
        service = self.service(fx.mobile_home_with_speed_dial())
        service.get_speed_dial()
        self.assertIsNotNone(service._speed_dial_last_good())
        service._forget_speed_dial_last_good()
        self.assertIsNone(service._speed_dial_last_good())
        source = (ROOT / "ytmusic_service.py").read_text(encoding="utf-8")
        body = source[source.index("    def disconnect(self)"):source.index("\n    def ", source.index("    def disconnect(self)") + 10)]
        self.assertIn("self._forget_speed_dial_last_good()", body)


class PinTests(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.mkdtemp(prefix="mix-speed-dial-pins-")
        self.addCleanup(shutil.rmtree, self.work, True)
        self.lines = []

    def service(self):
        return ytmusic_service.YouTubeMusicService(self.work, str(ROOT / "vendor"), self.lines.append)

    def item(self, kind, item_id, **extra):
        return {"type": kind, "id": item_id, "title": f"{kind} {item_id}", "thumbnail": "https://example.invalid/a.jpg", **extra}

    def test_pins_keep_order_drop_junk_and_persist(self):
        saved = self.service().set_speed_dial_pins([
            self.item("album", "B"), self.item("song", "A"), self.item("album", "B"),
            {"type": "bogus", "id": "x", "title": "x"}, {"type": "album", "id": "", "title": "no id"}, "junk"])
        self.assertEqual([(pin["type"], pin["id"]) for pin in saved], [("album", "B"), ("song", "A")])
        self.assertTrue(all(pin["pinned"] for pin in saved))
        again = self.service()
        again.clear_cache()
        self.assertEqual([(pin["type"], pin["id"]) for pin in again.get_speed_dial_pins()], [("album", "B"), ("song", "A")])

    def test_pins_are_capped(self):
        saved = self.service().set_speed_dial_pins([self.item("album", str(index)) for index in range(40)])
        self.assertEqual(len(saved), sd.MAX_ITEMS)

    def test_no_pins_file_is_an_empty_list(self):
        self.assertEqual(self.service().get_speed_dial_pins(), [])


if __name__ == "__main__":
    unittest.main()


class UnexpectedResponseTests(unittest.TestCase):
    """2026-11-28 00:01:53: the saved-episodes (SE) playlist answered without contents and the
    raw ytmusicapi error, with the whole response echoed, reached the user."""

    ERROR = ("Unable to find 'contents' using path ['contents', 'twoColumnBrowseResultsRenderer', 'tabs', 0, 'tabRenderer', "
             "'content', 'sectionListRenderer', 'contents', 0] on {'responseContext': {'serviceTrackingParams': []}}, exception: 'contents'")

    def test_parser_errors_are_recognised_and_shortened(self):
        self.assertTrue(sd.is_parser_error(Exception(self.ERROR)))
        self.assertTrue(sd.is_parser_error(KeyError("contents")))
        self.assertFalse(sd.is_parser_error(RuntimeError("offline")))
        short = sd.short_error(Exception(self.ERROR))
        self.assertTrue(short.endswith("on <response>"))
        self.assertNotIn("responseContext", short)

    def test_saved_episodes_without_contents_show_none(self):
        work = tempfile.mkdtemp(prefix="mix-saved-episodes-")
        self.addCleanup(shutil.rmtree, work, True)
        lines = []
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), lines.append)
        service.settings["auth"] = {"placeholder": "not-a-credential"}
        error = self.ERROR

        class Client:
            context = {"context": {"client": {"clientName": "WEB_REMIX"}}}

            def get_saved_episodes(self, limit=None):
                raise Exception(error)
        service._client_for_request = lambda authenticated=None: Client()
        self.assertEqual(service.get_library("episodes", 50)["items"], [])
        text = "\n".join(lines)
        self.assertIn("saved episodes unavailable", text)
        self.assertNotIn("responseContext", text)

    def test_the_backend_answers_a_short_line_for_parser_errors(self):
        backend = (ROOT / "mix_backend.py").read_text(encoding="utf-8")
        start = backend.index("    async def _youtube_music_result(")
        body = backend[start:backend.index("\n    async def ", start + 10)]
        self.assertIn("mix_speed_dial.is_parser_error(exc)", body)
        self.assertIn('"error": YOUTUBE_MUSIC_UNEXPECTED_RESPONSE', body)
        i18n = (ROOT / "src" / "i18n.ts").read_text(encoding="utf-8")
        self.assertIn('"YouTube Music returned an unexpected response": "youtubeMusicUnexpected"', i18n)
