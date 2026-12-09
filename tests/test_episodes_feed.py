"""1.6.1 (Core 3.4.27, queue AV3): Podcasts' "New episodes" auto playlist and the Episodes section (ytmusic_service).

The causes: ytmusicapi's parsers for RDPN and SE find nothing (or raise) when YouTube Music draws the list with the
other renderer, the failure was only logged as "showing none", and the empty answer was then kept in the library cache
file with no age limit, so the feed stayed empty for good. YouTube Music's own "New Episodes" item (VLRDPN) opened the
playlist page, which cannot read an episodes list.
"""
from pathlib import Path
import json
import os
import shutil
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import ytmusic_service  # noqa: E402


def mmrir(video_id, title):
    """An episode row as YouTube Music draws it on RDPN (musicMultiRowListItemRenderer)."""
    return {"musicMultiRowListItemRenderer": {
        "title": {"runs": [{"text": title, "navigationEndpoint": {"browseEndpoint": {"browseId": f"MPED{video_id}"}}}]},
        "subtitle": {"runs": [{"text": "Dec 8, 2026"}]},
        "description": {"runs": [{"text": "About it"}]},
        "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [{"url": f"https://i.ytimg.com/vi/{video_id}/hq.jpg", "width": 480, "height": 360}]}}},
        "onTap": {"watchEndpoint": {"videoId": video_id, "watchEndpointMusicSupportedConfigs": {"watchEndpointMusicConfig": {"musicVideoType": "MUSIC_VIDEO_TYPE_PODCAST_EPISODE"}}}},
    }}


def page(*rows):
    """A browse page with the rows deep inside a layout ytmusicapi's parser does not expect."""
    return {"contents": {"twoColumnBrowseResultsRenderer": {"secondaryContents": {"sectionListRenderer": {"contents": [
        {"musicPlaylistShelfRenderer": {"contents": list(rows)}}]}}}}}


class FakeClient:
    def __init__(self, rdpn=None, se=None, parsed_rdpn=None, parsed_se=None):
        self.calls = []
        self.pages = {"VLRDPN": page(*(rdpn or [])), "VLSE": page(*(se or []))}
        self.parsed_rdpn = parsed_rdpn
        self.parsed_se = parsed_se

    def get_episodes_playlist(self, playlist_id="RDPN"):
        self.calls.append(("episodes_playlist", playlist_id))
        if self.parsed_rdpn is None:
            raise KeyError("contents")
        return {"episodes": self.parsed_rdpn}

    def get_saved_episodes(self, limit=100):
        self.calls.append(("saved_episodes", limit))
        return {"tracks": self.parsed_se or []}

    def _send_request(self, endpoint, body, additionalParams=""):
        self.calls.append(("browse", body.get("browseId")))
        return self.pages.get(body.get("browseId"), {})

    def get_library_podcasts(self, limit=25, order=None):
        self.calls.append(("library_podcasts", limit))
        return [{"title": "New Episodes", "channel": {"id": None, "name": "Auto playlist"}, "browseId": "VLRDPN", "podcastId": "RDPN",
                 "thumbnails": [{"url": "https://www.gstatic.com/youtube/media/ytm/images/pbg/new-episodes.png", "width": 226, "height": 226}]},
                {"title": "A Show", "channel": {"id": "UC1", "name": "Host"}, "browseId": "MPSPshow1", "podcastId": "PLshow1", "thumbnails": []}]

    def get_playlist(self, *args, **kwargs):
        raise AssertionError("an episodes list is never read as a playlist page")


class Base(unittest.TestCase):
    def make_service(self, client):
        work = tempfile.mkdtemp(prefix="mix-episodes-test-")
        self.addCleanup(shutil.rmtree, work, True)
        self.lines = []
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), self.lines.append)
        service._has_auth = lambda: True
        service._client_for_request = lambda authenticated=None: client
        service._independent_client_for_request = lambda authenticated=None: client
        return service


class NewEpisodesTests(Base):
    def test_rdpn_is_read_from_the_page_when_the_parser_fails_and_the_failure_is_logged(self):
        client = FakeClient(rdpn=[mmrir("ep1", "One"), mmrir("ep2", "Two"), mmrir("ep1", "One again")])
        service = self.make_service(client)
        items = service.get_library("new_episodes", 60)["items"]
        self.assertEqual([item["videoId"] for item in items], ["ep1", "ep2"])
        self.assertTrue(all(item["isPodcast"] and item["type"] == "track" for item in items))
        self.assertEqual(items[0]["images"][0]["url"], "https://i.ytimg.com/vi/ep1/hq.jpg")
        self.assertIn(("browse", "VLRDPN"), client.calls)
        self.assertTrue(any("could not read the list" in line for line in self.lines), self.lines)

    def test_an_empty_feed_is_never_kept(self):
        client = FakeClient(rdpn=[])
        service = self.make_service(client)
        self.assertEqual(service.get_library("new_episodes", 60), {"items": []})
        self.assertTrue(any("returned none" in line for line in self.lines), self.lines)
        self.assertNotIn("new_episodes", service._read_library_cache())
        # The next read asks again (no session or disk cache of the empty answer) and finds the new episodes.
        client.pages["VLRDPN"] = page(mmrir("ep9", "Nine"))
        self.assertEqual([item["videoId"] for item in service.get_library("new_episodes", 60)["items"]], ["ep9"])

    def test_a_feed_older_than_half_an_hour_is_read_again(self):
        client = FakeClient(parsed_rdpn=[{"videoId": "old1", "title": "Old", "videoType": "MUSIC_VIDEO_TYPE_PODCAST_EPISODE"}])
        service = self.make_service(client)
        service.get_library("new_episodes", 60)
        cache = service._read_library_cache()
        cache["new_episodes"]["updatedAt"] = time.time() - service.FEED_CACHE_SECONDS - 5
        service._cache.clear()
        for name in os.listdir(service.response_cache_dir):
            os.remove(os.path.join(service.response_cache_dir, name))
        client.parsed_rdpn = [{"videoId": "new1", "title": "New", "videoType": "MUSIC_VIDEO_TYPE_PODCAST_EPISODE"}]
        self.assertEqual([item["videoId"] for item in service.get_library("new_episodes", 60)["items"]], ["new1"])

    def test_the_new_episodes_item_opens_the_episode_list(self):
        client = FakeClient(rdpn=[mmrir("ep1", "One")])
        service = self.make_service(client)
        shows = service.get_library("podcasts", 50)["items"]
        self.assertEqual((shows[0]["id"], shows[0]["type"], shows[0].get("isPodcast")), ("RDPN", "playlist", True))
        self.assertEqual(shows[1]["id"], "MPSPshow1")
        for item_id in ("RDPN", "VLRDPN"):
            detail = service.get_detail("playlist", item_id)
            self.assertEqual([track["videoId"] for track in detail["tracks"]], ["ep1"])
            self.assertEqual(detail["item"]["id"], "RDPN")


class EpisodesSectionTests(Base):
    def test_episodes_are_the_saved_ones_then_the_new_ones(self):
        client = FakeClient(rdpn=[mmrir("ep1", "One"), mmrir("ep2", "Two")], se=[mmrir("ep2", "Two"), mmrir("ep3", "Three")])
        service = self.make_service(client)
        items = service.get_library("episodes", 50)["items"]
        self.assertEqual([item["videoId"] for item in items], ["ep2", "ep3", "ep1"])

    def test_an_account_without_saved_episodes_still_sees_episodes(self):
        client = FakeClient(rdpn=[mmrir("ep1", "One")])
        service = self.make_service(client)
        self.assertEqual([item["videoId"] for item in service.get_library("episodes", 50)["items"]], ["ep1"])

    def test_a_refused_sign_in_still_raises(self):
        client = FakeClient()

        def refused(*args, **kwargs):
            raise Exception("Server returned HTTP 401: Unauthorized. Please provide authentication")
        client.get_episodes_playlist = refused
        client._send_request = refused
        service = self.make_service(client)
        with self.assertRaises(RuntimeError):
            service.get_library("new_episodes", 60)


if __name__ == "__main__":
    unittest.main()
