"""1.4.1: Like (ytmusicapi rate_song / likeStatus) and pictures the page could not load (ytmusic_service)."""
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import ytmusic_service  # noqa: E402


class FakeClient:
    def __init__(self, status="LIKE", fail=None):
        self.status = status
        self.fail = fail
        self.calls = []

    def get_watch_playlist(self, videoId=None, playlistId=None, limit=25, radio=False, shuffle=False):
        self.calls.append(("watch", videoId, limit))
        if self.fail:
            raise self.fail
        return {"tracks": [{"videoId": videoId, "title": "Song", "likeStatus": self.status}]}

    def rate_song(self, videoId, rating):
        self.calls.append(("rate", videoId, getattr(rating, "value", rating)))
        if self.fail:
            raise self.fail
        return {}

    def get_podcast(self, playlistId, limit=100):
        self.calls.append(("podcast", playlistId))
        return {"thumbnails": [{"url": "https://yt3.googleusercontent.com/show=w60-h60-l90-rj", "width": 60, "height": 60}]}


class LikeTests(unittest.TestCase):
    def make_service(self, client, signed_in=True):
        work = tempfile.mkdtemp(prefix="mix-like-test-")
        self.addCleanup(shutil.rmtree, work, True)
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), lambda line: None)
        service._has_auth = lambda: signed_in
        service._independent_client_for_request = lambda authenticated=None: client
        service._client_for_request = lambda authenticated=None: client
        return service

    def test_reads_the_rating_once_and_keeps_it(self):
        client = FakeClient("LIKE")
        service = self.make_service(client)
        self.assertEqual(service.get_like_status("abc123"), {"videoId": "abc123", "liked": True})
        self.assertEqual(service.get_like_status("abc123")["liked"], True)
        self.assertEqual([call for call in client.calls if call[0] == "watch"], [("watch", "abc123", 1)])

    def test_indifferent_is_not_liked_and_unknown_is_none(self):
        self.assertIs(self.make_service(FakeClient("INDIFFERENT")).get_like_status("v1")["liked"], False)
        self.assertIsNone(self.make_service(FakeClient("")).get_like_status("v2")["liked"])
        self.assertIsNone(self.make_service(FakeClient(fail=RuntimeError("boom"))).get_like_status("v3")["liked"])

    def test_signed_out_sends_nothing(self):
        client = FakeClient("LIKE")
        self.assertIsNone(self.make_service(client, signed_in=False).get_like_status("v1")["liked"])
        self.assertEqual(client.calls, [])
        with self.assertRaises(RuntimeError):
            self.make_service(client, signed_in=False).rate_song("v1", True)
        self.assertEqual(client.calls, [])

    def test_rate_song_likes_and_unlikes_and_answers_at_once(self):
        client = FakeClient("INDIFFERENT")
        service = self.make_service(client)
        self.assertEqual(service.rate_song("v1", True), {"videoId": "v1", "liked": True})
        self.assertIn(("rate", "v1", "LIKE"), client.calls)
        self.assertTrue(service.get_like_status("v1")["liked"])
        self.assertFalse([call for call in client.calls if call[0] == "watch"], "the set rating answers without a request")
        service.rate_song("v1", False)
        self.assertIn(("rate", "v1", "INDIFFERENT"), client.calls)
        self.assertFalse(service.get_like_status("v1")["liked"])

    def test_ids_are_cleaned(self):
        client = FakeClient("LIKE")
        service = self.make_service(client)
        self.assertEqual(service.get_like_status("ab c/1?")["videoId"], "abc1")
        with self.assertRaises(RuntimeError):
            service.rate_song("", True)


class PictureTests(unittest.TestCase):
    def make_service(self):
        work = tempfile.mkdtemp(prefix="mix-picture-test-")
        self.addCleanup(shutil.rmtree, work, True)
        return ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), lambda line: None)

    def test_only_youtube_picture_hosts_over_https(self):
        allowed = ytmusic_service.YouTubeMusicService.image_url_allowed
        self.assertTrue(allowed("https://yt3.googleusercontent.com/abc=s1200"))
        self.assertTrue(allowed("https://lh3.googleusercontent.com/abc"))
        self.assertTrue(allowed("https://i.ytimg.com/vi/x/sddefault.jpg"))
        self.assertTrue(allowed("//yt3.ggpht.com/abc"))
        for url in ("http://yt3.googleusercontent.com/a", "https://evil.example/googleusercontent.com/a",
                    "https://googleusercontent.com.evil.example/a", "https://user:pw@lh3.googleusercontent.com/a",
                    "https://lh3.googleusercontent.com:8443/a", "file:///etc/passwd", "https://127.0.0.1/a", ""):
            self.assertFalse(allowed(url), url)

    def test_refused_urls_are_never_fetched(self):
        service = self.make_service()
        with mock.patch.object(ytmusic_service.urllib.request, "urlopen") as urlopen:
            self.assertEqual(service.fetch_image("https://example.com/a.jpg"), "")
            urlopen.assert_not_called()

    def test_fetches_an_image_once_as_a_data_url_without_cookies(self):
        service = self.make_service()

        class Response:
            headers = {"Content-Type": "image/jpeg"}

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def geturl(self):
                return "https://yt3.googleusercontent.com/abc"

            def read(self, limit):
                return b"\xff\xd8jpeg"

        with mock.patch.object(ytmusic_service.urllib.request, "urlopen", return_value=Response()) as urlopen:
            first = service.fetch_image("https://yt3.googleusercontent.com/abc")
            second = service.fetch_image("https://yt3.googleusercontent.com/abc")
        self.assertTrue(first.startswith("data:image/jpeg;base64,"))
        self.assertEqual(first, second)
        self.assertEqual(urlopen.call_count, 1)
        request = urlopen.call_args[0][0]
        self.assertNotIn("Cookie", request.headers)
        self.assertNotIn("Authorization", request.headers)

    def test_non_images_and_svg_are_refused(self):
        service = self.make_service()

        def response(content_type):
            class Response:
                headers = {"Content-Type": content_type}

                def __enter__(self):
                    return self

                def __exit__(self, *exc):
                    return False

                def geturl(self):
                    return "https://yt3.googleusercontent.com/x"

                def read(self, limit):
                    return b"<svg/>"
            return Response()

        for index, content_type in enumerate(("text/html", "image/svg+xml")):
            with mock.patch.object(ytmusic_service.urllib.request, "urlopen", return_value=response(content_type)):
                self.assertEqual(service.fetch_image(f"https://yt3.googleusercontent.com/x{index}"), "")

    def test_podcast_art_comes_from_the_show_page(self):
        service = self.make_service()
        client = FakeClient()
        service._independent_client_for_request = lambda authenticated=None: client
        art = service.get_podcast_art("VLMPSPPLshow1")
        self.assertEqual(client.calls, [("podcast", "MPSPPLshow1")])
        self.assertTrue(art["images"] and art["images"][0]["url"].startswith("https://yt3.googleusercontent.com/show="))
        self.assertEqual(service.get_podcast_art("PLnotashow"), {"images": []})

    def test_podcast_art_adds_the_newest_episode_frames_after_the_show_art(self):
        class EpisodeClient(FakeClient):
            def get_podcast(self, playlistId, limit=100):
                self.calls.append(("podcast", playlistId, limit))
                return {
                    "thumbnails": [],
                    "episodes": [
                        {"thumbnails": [{"url": f"https://i.ytimg.com/vi/ep{n}/hqdefault.jpg", "width": 480, "height": 360}]}
                        for n in range(5)
                    ],
                }

        service = self.make_service()
        client = EpisodeClient()
        service._independent_client_for_request = lambda authenticated=None: client
        art = service.get_podcast_art("MPSPPLshow2")
        self.assertEqual(client.calls, [("podcast", "MPSPPLshow2", 3)])
        self.assertEqual([image["url"] for image in art["images"]],
                         [f"https://i.ytimg.com/vi/ep{n}/hqdefault.jpg" for n in range(3)])

    def test_podcast_art_falls_back_to_the_shows_playlist_when_its_page_cannot_be_read(self):
        class BrokenPageClient(FakeClient):
            def get_podcast(self, playlistId, limit=100):
                self.calls.append(("podcast", playlistId))
                raise KeyError("header")

            def get_playlist(self, playlistId, limit=100):
                self.calls.append(("playlist", playlistId))
                return {"thumbnails": [{"url": "https://i.ytimg.com/vi/pl/hqdefault.jpg", "width": 480, "height": 360}],
                        "tracks": [{"thumbnails": [{"url": "https://i.ytimg.com/vi/t1/hqdefault.jpg"}]}]}

        service = self.make_service()
        client = BrokenPageClient()
        service._independent_client_for_request = lambda authenticated=None: client
        art = service.get_podcast_art("MPSPPLshow3")
        self.assertEqual(client.calls, [("podcast", "MPSPPLshow3"), ("playlist", "PLshow3")])
        self.assertEqual([image["url"] for image in art["images"]],
                         ["https://i.ytimg.com/vi/pl/hqdefault.jpg", "https://i.ytimg.com/vi/t1/hqdefault.jpg"])

    def test_podcast_art_with_no_pictures_is_not_kept(self):
        class EmptyClient(FakeClient):
            def get_podcast(self, playlistId, limit=100):
                self.calls.append(("podcast", playlistId))
                return {"thumbnails": [], "episodes": []}

        service = self.make_service()
        client = EmptyClient()
        service._independent_client_for_request = lambda authenticated=None: client
        self.assertEqual(service.get_podcast_art("MPSPRDshow4"), {"images": []})
        self.assertEqual(service.get_podcast_art("MPSPRDshow4"), {"images": []})
        self.assertEqual(client.calls, [("podcast", "MPSPRDshow4"), ("podcast", "MPSPRDshow4")])


if __name__ == "__main__":
    unittest.main()
