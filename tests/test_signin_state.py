"""YouTube Music's sign-in state, what is hidden while it has expired, and the
history dial's artist pictures (ytmusic_service.py). Fixtures only: no credential, cookie
or auth file is read; the stored "auth" is a placeholder the service only tests for presence."""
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

import speed_dial_fixtures as fx  # noqa: E402
import ytmusic_service  # noqa: E402
from test_speed_dial import FakeClient  # noqa: E402

PLACEHOLDER = {"placeholder": "not-a-credential"}


class Client(FakeClient):
    """FakeClient plus the home, library and artist pages, and an optional 401 history."""

    def __init__(self, log, history_status=None, pictures=None, playlists_error=None, episodes=None, **options):
        super().__init__(log, **options)
        self.history_status = history_status
        self.pictures = pictures or {}
        self.playlists_error = playlists_error
        self.episodes = episodes

    def get_history(self):
        if self.history_status:
            self.log.append(("history", self.context["context"]["client"]["clientName"]))
            raise RuntimeError(f"Server returned HTTP {self.history_status}: Unauthorized.\nLogin required")
        return super().get_history()

    def get_artist(self, channelId):
        self.log.append(("artist", channelId))
        return {"radioId": "RDEMx", "songs": {"results": []}, "thumbnails": copy.deepcopy(self.pictures.get(channelId, []))}

    def get_home(self, limit=8):
        return [{"title": "Mixed for you", "contents": [
            {"title": "Generic Hits", "playlistId": "PLgeneric", "thumbnails": [], "description": ""}]}]

    def get_library_playlists(self, limit=30):
        if self.playlists_error:
            raise RuntimeError(self.playlists_error)
        return []

    def get_explore(self):
        return {"new_releases": []}

    def get_episodes_playlist(self, playlist_id="RDPN"):
        self.log.append(("episodes", playlist_id))
        if self.episodes is None:
            raise RuntimeError("Server returned HTTP 401: Unauthorized.")
        return {"episodes": self.episodes}


class SignInStateTests(unittest.TestCase):
    def make_service(self, signed_in=True, **options):
        work = tempfile.mkdtemp(prefix="mix-signin-test-")
        self.addCleanup(shutil.rmtree, work, True)
        self.lines = []
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), self.lines.append)
        if signed_in:
            service.settings["auth"] = dict(PLACEHOLDER)
        log = []
        make = lambda authenticated=None: Client(log, **options)
        service._independent_client_for_request = make
        service._client_for_request = make
        return service, log

    def state_lines(self):
        return [line for line in self.lines if "sign-in state" in line]

    def assert_no_credentials_logged(self):
        text = "\n".join(self.lines)
        self.assertNotIn("not-a-credential", text)
        self.assertNotIn("placeholder", text)
        self.assertNotIn("Cookie", text)
        self.assertNotIn("Authorization", text)

    def test_no_sign_in_stored_is_signed_out(self):
        service, _log = self.make_service(signed_in=False)
        self.assertEqual(service.auth_state(), {"state": "signed_out"})
        self.assertEqual(service.auth_state(), {"state": "signed_out"})
        self.assertEqual(len(self.state_lines()), 1)  # logged once per change

    def test_expired_when_youtube_answers_signed_out_and_the_history_refuses(self):
        anonymous = fx.mobile_home([fx.speed_dial_shelf()], logged_in="0")
        service, log = self.make_service(response=anonymous, history_status=401)
        self.assertEqual(service.auth_state(), {"state": "unknown"})
        result = service.get_speed_dial()
        self.assertEqual((result["reason"], result["expired"], result["items"]), ("signed_out", True, []))
        self.assertEqual(service.auth_state(), {"state": "expired"})
        lines = self.state_lines()
        self.assertEqual(len(lines), 2)  # unknown, then expired: once per change
        self.assertIn("sign-in state: expired (home feed answered signed out)", lines[-1])
        self.assertIn("the sign-in has expired; nothing is shown", "\n".join(self.lines))
        self.assert_no_credentials_logged()

    def test_an_expired_sign_in_never_serves_the_last_good_or_a_cached_dial(self):
        service, _log = self.make_service()
        good = service.get_speed_dial()
        self.assertTrue(good["items"])
        # The same service, later: YouTube now answers as nobody.
        anonymous = fx.mobile_home([fx.speed_dial_shelf()], logged_in="0")
        log = []
        service._independent_client_for_request = lambda authenticated=None: Client(log, response=anonymous, history_status=403)
        service._note_auth(False, "test")
        result = service.get_speed_dial()
        self.assertEqual((result["reason"], result["items"]), ("signed_out", []))
        self.assertTrue(log)  # asked again rather than serving the held answer

    def test_the_history_answering_means_signed_in(self):
        service, _log = self.make_service(response=fx.mobile_home_without_speed_dial(), history=fx.history_tracks())
        service.get_speed_dial()
        self.assertEqual(service.auth_state(), {"state": "signed_in"})

    def test_disconnect_forgets_the_state(self):
        service, _log = self.make_service()
        service._note_auth(False, "test")
        service.cancel_browser_auth = lambda: None
        service.disconnect()
        self.assertEqual(service.auth_state(), {"state": "signed_out"})

    def test_generic_home_playlists_are_never_shown_as_yours_while_expired(self):
        service, _log = self.make_service(playlists_error="Server returned HTTP 401: Unauthorized.")
        home = service.get_home()
        self.assertEqual(home["playlists"]["items"], [])
        self.assertEqual(service.auth_state(), {"state": "expired"})

    def test_new_episodes_come_from_the_followed_podcasts_list(self):
        episode = {"videoId": "ep0000001", "title": "Episode 1", "author": {"name": "Show"}, "thumbnails": [],
                   "duration": "30 min", "date": "Today"}
        service, log = self.make_service(episodes=[episode])
        result = service.get_library("new_episodes", 60)
        self.assertIn(("episodes", "RDPN"), log)
        self.assertEqual(len(result["items"]), 1)

    def test_a_refused_library_reads_as_sign_in_expired(self):
        service, _log = self.make_service(episodes=None)
        with self.assertRaises(RuntimeError) as caught:
            service.get_library("new_episodes", 60)
        self.assertEqual(str(caught.exception), ytmusic_service.YouTubeMusicService.SIGN_IN_EXPIRED)
        self.assertEqual(service.auth_state(), {"state": "expired"})

    def test_history_artist_tiles_use_the_artists_own_picture_and_it_is_cached(self):
        pictures = {fx.BAND[1]: fx.artist_picture("band")}
        service, log = self.make_service(response=fx.mobile_home_without_speed_dial(), history=fx.spread_history_tracks(), pictures=pictures)
        result = service.get_speed_dial()
        artists = [item for item in result["items"] if item["type"] == "artist"]
        self.assertEqual(len(artists), 1)
        self.assertTrue(artists[0]["thumbnail"].startswith("https://lh3.googleusercontent.com/artist-band="))
        self.assertTrue(artists[0]["round"])
        self.assertEqual(sum(1 for entry in log if entry[0] == "artist"), 1)
        service.get_speed_dial(refresh=True)
        self.assertEqual(sum(1 for entry in log if entry[0] == "artist"), 1)  # the picture is cached
        self.assertNotIn("artist-band", "\n".join(self.lines))


if __name__ == "__main__":
    unittest.main()
