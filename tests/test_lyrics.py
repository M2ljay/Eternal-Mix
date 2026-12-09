"""Lyrics in Now Playing (Awesome Mix 1.6.0, Core 3.4.26 AN4): ytmusic_service.get_lyrics."""
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import ytmusic_service  # noqa: E402


class Line:
    """ytmusicapi's LyricLine (a dataclass with attributes)."""

    def __init__(self, text, start_time, end_time, id):
        self.text, self.start_time, self.end_time, self.id = text, start_time, end_time, id


class FakeLyricsClient:
    def __init__(self, log, browse_id="MPLYt_song", timed=None, plain=None, fail_timed=False, fail_watch=None):
        self.log, self.browse_id, self.timed, self.plain = log, browse_id, timed, plain
        self.fail_timed, self.fail_watch = fail_timed, fail_watch

    def get_watch_playlist(self, videoId=None, playlistId=None, limit=25, radio=False, shuffle=False):
        self.log.append(("watch", videoId))
        if self.fail_watch:
            raise self.fail_watch
        return {"tracks": [{"videoId": videoId}], "lyrics": self.browse_id}

    def get_lyrics(self, browseId, timestamps=False):
        self.log.append(("lyrics", browseId, timestamps))
        if timestamps and self.fail_timed:
            raise RuntimeError("mobile client refused")
        if timestamps and self.timed is not None:
            return {"lyrics": self.timed, "source": "Source: LyricFind", "hasTimestamps": True}
        if self.plain is None:
            return None
        return {"lyrics": self.plain, "source": "Source: Musixmatch", "hasTimestamps": False}


class LyricsTests(unittest.TestCase):
    def make(self, **client):
        work = tempfile.mkdtemp(prefix="mix-lyrics-test-")
        self.addCleanup(shutil.rmtree, work, True)
        logged = []
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), logged.append)
        service.settings["auth"] = {"cookie": "SAPISID=secret-cookie-value", "authorization": "SAPISIDHASH secret"}
        calls, asked = [], []

        def factory(authenticated=None):
            asked.append(authenticated)
            return FakeLyricsClient(calls, **client)
        service._independent_client_for_request = factory
        return service, calls, asked, logged

    def test_timed_lyrics_come_back_in_order(self):
        service, calls, asked, _ = self.make(timed=[Line("second", 5000, 7000, 2), Line("first", 1000, 4000, 1), Line("", 7000, 8000, 3)])
        answer = service.get_lyrics("song0000001")
        self.assertEqual(answer["status"], "timed")
        self.assertEqual([line["text"] for line in answer["lines"]], ["first", "second"])
        self.assertEqual(answer["lines"][0], {"text": "first", "start": 1000, "end": 4000})
        self.assertEqual(calls[0], ("watch", "song0000001"))
        self.assertEqual(calls[1], ("lyrics", "MPLYt_song", True))
        self.assertEqual(asked, [False])  # lyrics are public: never asked with the sign-in

    def test_plain_lyrics_when_no_timestamps(self):
        service, calls, _, _ = self.make(plain="\nVerse one\r\nline two\n\nChorus\n\n")
        answer = service.get_lyrics("song0000002")
        self.assertEqual(answer["status"], "plain")
        self.assertEqual([line["text"] for line in answer["lines"]], ["Verse one", "line two", "", "Chorus"])
        self.assertEqual(answer["source"], "Source: Musixmatch")

    def test_timed_request_failure_falls_back_to_plain(self):
        service, calls, _, _ = self.make(plain="Only words", fail_timed=True)
        answer = service.get_lyrics("song0000003")
        self.assertEqual(answer["status"], "plain")
        self.assertEqual(calls[-1], ("lyrics", "MPLYt_song", False))

    def test_no_lyrics_page_is_a_clean_none(self):
        service, calls, _, _ = self.make(browse_id=None)
        answer = service.get_lyrics("song0000004")
        self.assertEqual(answer, {"videoId": "song0000004", "status": "none", "lines": [], "source": ""})
        self.assertEqual(len(calls), 1)

    def test_cached_per_video_id(self):
        service, calls, _, _ = self.make(plain="Words")
        first = service.get_lyrics("song0000005")
        second = service.get_lyrics("song0000005")
        self.assertEqual(first, second)
        self.assertEqual(sum(1 for call in calls if call[0] == "watch"), 1)
        # Kept on disk too: a new service (a plugin restart) reads it without asking again.
        fresh = ytmusic_service.YouTubeMusicService(service.settings_dir if hasattr(service, "settings_dir") else str(Path(service.response_cache_dir).parent), str(ROOT / "vendor"), lambda line: None)
        fresh.response_cache_dir = service.response_cache_dir
        fresh._independent_client_for_request = lambda authenticated=None: self.fail("asked again")
        self.assertEqual(fresh.get_lyrics("song0000005"), first)

    def test_uploads_and_bad_ids_ask_nothing(self):
        service, calls, _, _ = self.make(plain="Words")
        service._remember_upload("upload00001")
        self.assertEqual(service.get_lyrics("upload00001")["status"], "none")
        self.assertEqual(service.get_lyrics("")["status"], "none")
        self.assertEqual(calls, [])

    def test_failure_raises_a_short_error_and_logs_no_credential(self):
        service, _, _, logged = self.make(fail_watch=RuntimeError("HTTP 400 for SAPISID=secret-cookie-value on {big body}"))
        with self.assertRaises(RuntimeError) as caught:
            service.get_lyrics("song0000006")
        self.assertEqual(str(caught.exception), "Lyrics unavailable")
        text = "\n".join(logged)
        self.assertIn("lyrics unavailable", text)
        self.assertNotIn("big body", text)
        # Failures are not cached: the next ask tries again.
        self.assertNotIn("song0000006", service._lyrics_cache)


if __name__ == "__main__":
    unittest.main()


class ItemArtTests(unittest.TestCase):
    """Home tile pictures (1.6.0, Core 3.4.26 AM9): ytmusic_service.get_item_art."""

    class Client:
        def __init__(self, log, playlist_fails=False):
            self.log, self.playlist_fails = log, playlist_fails

        def get_album(self, browse_id):
            self.log.append(("album", browse_id))
            return {"thumbnails": [{"url": "https://lh3.googleusercontent.com/album=w226-h226", "width": 226, "height": 226}]}

        def get_artist(self, channel_id):
            self.log.append(("artist", channel_id))
            return {"thumbnails": [{"url": "https://lh3.googleusercontent.com/artist=w540", "width": 540, "height": 540}]}

        def get_playlist(self, playlist_id, limit=100):
            self.log.append(("playlist", playlist_id))
            if self.playlist_fails:
                raise RuntimeError("cannot read a mix")
            return {"thumbnails": [], "tracks": [{"thumbnails": [{"url": "https://i.ytimg.com/vi/a/hq.jpg", "width": 480, "height": 360}]}]}

        def get_watch_playlist(self, videoId=None, playlistId=None, limit=25, radio=False, shuffle=False):
            self.log.append(("watch", playlistId))
            return {"tracks": [{"thumbnail": [{"url": "https://i.ytimg.com/vi/b/hq.jpg", "width": 480, "height": 360}]}]}

    def make(self, **options):
        work = tempfile.mkdtemp(prefix="mix-item-art-test-")
        self.addCleanup(shutil.rmtree, work, True)
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), lambda line: None)
        log = []
        service._independent_client_for_request = lambda authenticated=None: self.Client(log, **options)
        return service, log

    def test_album_artist_playlist_sources(self):
        service, log = self.make()
        self.assertIn("album", service.get_item_art("album", "MPREb_x")["images"][0]["url"])
        self.assertIn("artist", service.get_item_art("artist", "UCabc")["images"][0]["url"])
        self.assertIn("/vi/a/", service.get_item_art("playlist", "VLPLabc")["images"][0]["url"])
        self.assertEqual(log, [("album", "MPREb_x"), ("artist", "UCabc"), ("playlist", "PLabc")])

    def test_a_mix_falls_back_to_its_watch_playlist(self):
        service, log = self.make(playlist_fails=True)
        images = service.get_item_art("playlist", "RDTMAK5uy_mix")["images"]
        self.assertIn("/vi/b/", images[0]["url"])
        self.assertEqual(log[-1], ("watch", "RDTMAK5uy_mix"))

    def test_nothing_to_ask(self):
        service, log = self.make()
        self.assertEqual(service.get_item_art("album", "notAnAlbum"), {"images": []})
        self.assertEqual(log, [])
