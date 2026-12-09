"""1.5.0 (Core 3.4.25, queue AI): YouTube Music Uploads and the "Liked Uploads" playlist (ytmusic_service)."""
from pathlib import Path
import shutil
import sys
import tempfile
import types
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import ytmusic_service  # noqa: E402

ALBUM_ID = "FEmusic_library_privately_owned_release_detailb_po_ALBUM"
ARTIST_ID = "FEmusic_library_privately_owned_artist_detaila_po_ARTIST"
PLAYLIST_ID = "PLlikeduploads123"
SECRET_COOKIE = "SAPISID=very-secret-cookie"


def upload_song(video_id, title="Song", album=True, artist=True):
    return {
        "entityId": f"t_po_{video_id}",
        "videoId": video_id,
        "title": title,
        "duration": "3:00",
        "duration_seconds": 180,
        "artists": [{"name": "Me", "id": ARTIST_ID}] if artist else None,
        "album": {"name": "Home Tapes", "id": ALBUM_ID} if album else None,
        "likeStatus": "INDIFFERENT",
        "thumbnails": [{"url": "https://lh3.googleusercontent.com/up=w60-h60", "width": 60, "height": 60}],
    }


class FakeClient:
    """A ytmusicapi client with the upload and playlist calls the service uses, recording every call."""

    def __init__(self, uploads=None, own_playlists=None):
        self.calls = []
        self.uploads = uploads if uploads is not None else [upload_song("up1", "One"), upload_song("up2", "Two")]
        self.own_playlists = own_playlists or []
        self.playlists = {}
        self.next_set = 0
        self.fail_get_playlist = None

    # library
    def get_library_upload_songs(self, limit=25, order=None):
        self.calls.append(("upload_songs", limit))
        return list(self.uploads)

    def get_library_upload_albums(self, limit=25, order=None):
        self.calls.append(("upload_albums", limit))
        return [{"browseId": ALBUM_ID, "playlistId": None, "title": "Home Tapes", "type": "Album",
                 "thumbnails": [{"url": "https://lh3.googleusercontent.com/a=w226-h226", "width": 226, "height": 226}],
                 "artists": [{"name": "Me", "id": ARTIST_ID}], "year": "2024"}]

    def get_library_upload_artists(self, limit=25, order=None):
        self.calls.append(("upload_artists", limit))
        return [{"browseId": ARTIST_ID, "artist": "Me", "songs": "2", "thumbnails": []}]

    def get_library_upload_album(self, browseId):
        self.calls.append(("upload_album", browseId))
        return {"title": "Home Tapes", "type": "Album", "artists": [{"name": "Me", "id": ARTIST_ID}],
                "thumbnails": [{"url": "https://lh3.googleusercontent.com/a=w544-h544", "width": 544, "height": 544}],
                "audioPlaylistId": "MLPRb_po_x",
                "tracks": [dict(upload_song("up1", "One", artist=False), thumbnails=None),
                           dict(upload_song("up2", "Two", artist=False), thumbnails=None)]}

    def get_library_upload_artist(self, browseId, limit=25):
        self.calls.append(("upload_artist", browseId, limit))
        return [upload_song("up1", "One"), upload_song("up3", "Three", album=False)]

    def get_library_songs(self, limit=25):
        self.calls.append(("library_songs", limit))
        return []

    def get_library_playlists(self, limit=25):
        self.calls.append(("library_playlists", limit))
        return list(self.own_playlists)

    # search
    def search(self, query, filter=None, scope=None, limit=20, ignore_spelling=False):
        self.calls.append(("search", filter, scope))
        if scope == "uploads":
            return [{"resultType": "song", "videoId": "up1", "title": "One", "artists": [{"name": "Me", "id": ARTIST_ID}],
                     "album": {"name": "Home Tapes", "id": ALBUM_ID}, "thumbnails": []},
                    {"resultType": "album", "browseId": ALBUM_ID, "title": "Home Tapes", "artist": "Me", "thumbnails": []}]
        return []

    # playlists and ratings
    def create_playlist(self, title, description, privacy_status="PRIVATE", video_ids=None, source_playlist=None):
        self.calls.append(("create", title, privacy_status, tuple(video_ids or ())))
        self.playlists[PLAYLIST_ID] = []
        for vid in video_ids or []:
            self.next_set += 1
            self.playlists[PLAYLIST_ID].append({"videoId": vid, "setVideoId": f"set{self.next_set}", "title": vid})
        return PLAYLIST_ID

    def get_playlist(self, playlistId, limit=100, related=False, suggestions_limit=0):
        self.calls.append(("get_playlist", playlistId, limit))
        if self.fail_get_playlist:
            raise self.fail_get_playlist
        if playlistId in ("LM", "VLLM"):
            return {"title": "Liked Music", "tracks": [{"videoId": "song1", "title": "A song", "artists": [{"name": "Band", "id": "UC1"}],
                                                       "album": {"name": "LP", "id": "MPRE1"}}]}
        if playlistId not in self.playlists:
            raise Exception("Server returned HTTP 404: Not Found.")
        tracks = [dict(entry, videoType="MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK",
                       artists=[{"name": "Me", "id": ARTIST_ID}], album={"name": "Home Tapes", "id": ALBUM_ID})
                  for entry in self.playlists[playlistId]]
        return {"title": "Liked Uploads", "tracks": tracks}

    def add_playlist_items(self, playlistId, videoIds=None, source_playlist=None, duplicates=False):
        self.calls.append(("add", playlistId, tuple(videoIds or ())))
        results = []
        for vid in videoIds or []:
            self.next_set += 1
            self.playlists.setdefault(playlistId, []).append({"videoId": vid, "setVideoId": f"set{self.next_set}", "title": vid})
            results.append({"videoId": vid, "setVideoId": f"set{self.next_set}"})
        return {"status": "STATUS_SUCCEEDED", "playlistEditResults": results}

    def remove_playlist_items(self, playlistId, videos):
        self.calls.append(("remove", playlistId, tuple((video["videoId"], video["setVideoId"]) for video in videos)))
        gone = {(video["videoId"], video["setVideoId"]) for video in videos}
        self.playlists[playlistId] = [entry for entry in self.playlists.get(playlistId, [])
                                      if (entry["videoId"], entry["setVideoId"]) not in gone]
        return "STATUS_SUCCEEDED"

    def rate_song(self, videoId, rating):
        self.calls.append(("rate", videoId))
        return {}

    def get_watch_playlist(self, videoId=None, playlistId=None, limit=25, radio=False, shuffle=False):
        self.calls.append(("watch", videoId))
        return {"tracks": [{"videoId": videoId, "title": "Song", "likeStatus": "LIKE"}]}


class Base(unittest.TestCase):
    def make_service(self, client=None, signed_in=True):
        work = tempfile.mkdtemp(prefix="mix-uploads-test-")
        self.addCleanup(shutil.rmtree, work, True)
        self.lines = []
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), self.lines.append)
        self.client = client or FakeClient()
        service._has_auth = lambda: signed_in
        service._independent_client_for_request = lambda authenticated=None: self.client
        service._client_for_request = lambda authenticated=None: self.client
        service.settings["profile"] = {"accountName": "Vonn test account"}
        return service

    def names(self, calls=None):
        return [call[0] for call in (calls if calls is not None else self.client.calls)]


class UploadSectionTests(Base):
    def test_three_upload_sections_through_the_library_cache(self):
        service = self.make_service()
        tracks = service.get_library("uploaded_tracks", 50)["items"]
        self.assertEqual([track["videoId"] for track in tracks], ["up1", "up2"])
        self.assertTrue(all(track["isUpload"] and track["type"] == "track" for track in tracks))
        albums = service.get_library("uploaded_albums", 50)["items"]
        self.assertEqual((albums[0]["type"], albums[0]["id"], albums[0]["isUpload"]), ("album", ALBUM_ID, True))
        artists = service.get_library("uploaded_artists", 50)["items"]
        self.assertEqual((artists[0]["type"], artists[0]["name"], artists[0]["isUpload"]), ("artist", "Me", True))
        self.assertEqual(self.names(), ["upload_songs", "upload_albums", "upload_artists"])
        # The second read comes from the cache; the library cache file keeps the songs for later sessions.
        service.get_library("uploaded_tracks", 50)
        self.assertEqual(self.names().count("upload_songs"), 1)
        self.assertIn("uploaded_tracks", service._read_library_cache())

    def test_signed_out_answers_are_empty_and_send_nothing(self):
        service = self.make_service(signed_in=False)
        for section in ("uploaded_tracks", "uploaded_albums", "uploaded_artists"):
            self.assertEqual(service.get_library(section, 50), {"items": []})
        self.assertEqual(self.client.calls, [])

    def test_an_account_without_uploads_gets_an_empty_list(self):
        service = self.make_service(FakeClient(uploads=[]))
        self.assertEqual(service.get_library("uploaded_tracks", 50), {"items": []})


class NormaliseTests(Base):
    def test_uploads_keep_entity_id_beside_video_id_and_tolerate_missing_ids(self):
        service = self.make_service()
        track = service.normalize_item(upload_song("up9", album=False, artist=False), "track", upload=True)
        self.assertEqual((track["videoId"], track["entityId"], track["isUpload"]), ("up9", "t_po_up9", True))
        self.assertEqual(track["artists"], [])
        self.assertEqual(track["album"]["id"], "")
        # Detected without the flag too: an entityId, the private video type, or an upload album / artist id.
        self.assertTrue(service.normalize_item(upload_song("upA"), "track")["isUpload"])
        self.assertTrue(service.normalize_item({"videoId": "upB", "title": "B", "videoType": "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK"}, "track")["isUpload"])
        self.assertTrue(service.normalize_item({"videoId": "upC", "title": "C", "album": {"id": ALBUM_ID, "name": "x"}}, "track")["isUpload"])
        song = service.normalize_item({"videoId": "song1", "title": "S", "videoType": "MUSIC_VIDEO_TYPE_ATV",
                                       "artists": [{"name": "Band", "id": "UC1"}], "album": {"id": "MPRE1", "name": "LP"}}, "track")
        self.assertNotIn("isUpload", song)
        self.assertNotIn("entityId", song)
        for vid in ("up9", "upA", "upB", "upC"):
            self.assertTrue(service.is_upload(vid), vid)
        self.assertFalse(service.is_upload("song1"))

    def test_upload_ids_survive_a_restart_through_the_library_cache(self):
        service = self.make_service()
        service.get_library("uploaded_tracks", 50)
        fresh = ytmusic_service.YouTubeMusicService(service.settings_dir, str(ROOT / "vendor"), lambda line: None)
        self.assertTrue(fresh.is_upload("up2"))
        self.assertFalse(fresh.is_upload("song1"))


class DetailRoutingTests(Base):
    def test_upload_album_page(self):
        service = self.make_service()
        detail = service.get_detail("album", ALBUM_ID)
        self.assertEqual(self.names(), ["upload_album"])
        self.assertEqual((detail["kind"], detail["item"]["name"], detail["item"]["isUpload"]), ("album", "Home Tapes", True))
        self.assertNotIn("playlistId", detail["item"], "no radio after an upload album")
        self.assertEqual([track["videoId"] for track in detail["tracks"]], ["up1", "up2"])
        for track in detail["tracks"]:
            self.assertEqual(track["artists"], [{"name": "Me", "id": ARTIST_ID}], "the album's artist")
            self.assertEqual(track["album"]["id"], ALBUM_ID)
            self.assertTrue(track["images"], "the album's art")

    def test_upload_artist_page_with_its_albums(self):
        service = self.make_service()
        detail = service.get_detail("artist", ARTIST_ID)
        self.assertEqual(self.client.calls[0][:2], ("upload_artist", ARTIST_ID))
        self.assertEqual(detail["item"]["name"], "Me")
        self.assertEqual([track["videoId"] for track in detail["tracks"]], ["up1", "up3"])
        self.assertEqual([album["id"] for album in detail["albums"]], [ALBUM_ID])

    def test_upload_pages_need_the_sign_in(self):
        with self.assertRaises(RuntimeError):
            self.make_service(signed_in=False).get_detail("album", ALBUM_ID)


class SearchTests(Base):
    def test_uploads_in_search_beside_the_catalog(self):
        service = self.make_service()
        result = service.search("one")
        self.assertIn(("search", None, "uploads"), self.client.calls)
        uploads = result["uploads"]["items"]
        self.assertEqual([(item["type"], item.get("videoId", item["id"])) for item in uploads], [("track", "up1"), ("album", ALBUM_ID)])
        self.assertTrue(all(item["isUpload"] for item in uploads))

    def test_a_failed_uploads_search_matches_the_cached_uploads(self):
        client = FakeClient()
        original = client.search

        def search(query, filter=None, scope=None, limit=20, ignore_spelling=False):
            if scope == "uploads":
                raise RuntimeError("boom")
            return original(query, filter, scope, limit, ignore_spelling)

        client.search = search
        service = self.make_service(client)
        service.get_library("uploaded_tracks", 50)
        self.assertEqual([item["videoId"] for item in service.search("two")["uploads"]["items"]], ["up2"])

    def test_signed_out_search_has_no_uploads(self):
        service = self.make_service(signed_in=False)
        self.assertEqual(service.search("one")["uploads"]["items"], [])
        self.assertNotIn(("search", None, "uploads"), self.client.calls)


class LikedUploadsTests(Base):
    def test_first_like_creates_the_playlist_once_then_adds(self):
        service = self.make_service(FakeClient(own_playlists=[{"playlistId": "PLmine", "title": "Liked Uploads"}]))
        service.get_library("uploaded_tracks", 50)
        self.assertEqual(service.rate_song("up1", True), {"videoId": "up1", "liked": True})
        self.assertEqual([call for call in self.client.calls if call[0] == "create"], [("create", "Liked Uploads", "PRIVATE", ("up1",))])
        self.assertNotIn("library_playlists", self.names(), "never adopted by title")
        self.assertEqual(service.liked_uploads_playlist_id(), PLAYLIST_ID)
        service.rate_song("up2", True)
        self.assertEqual(self.names().count("create"), 1, "created once")
        self.assertIn(("add", PLAYLIST_ID, ("up2",)), self.client.calls)
        self.assertNotIn("rate", self.names(), "never rate_song for an upload")
        self.assertEqual(service.get_like_status("up2"), {"videoId": "up2", "liked": True})

    def test_the_id_is_kept_and_found_by_id_after_a_restart(self):
        service = self.make_service()
        service.rate_song("up1", True, upload=True)
        fresh = ytmusic_service.YouTubeMusicService(service.settings_dir, str(ROOT / "vendor"), lambda line: None)
        fresh._has_auth = lambda: True
        fresh._independent_client_for_request = lambda authenticated=None: self.client
        fresh._client_for_request = lambda authenticated=None: self.client
        self.assertEqual(fresh.liked_uploads_playlist_id(), PLAYLIST_ID)
        self.assertTrue(fresh.get_like_status("up1", upload=True)["liked"])
        fresh.rate_song("up2", True, upload=True)
        self.assertEqual(self.names().count("create"), 1)

    def test_another_account_does_not_reuse_the_id(self):
        service = self.make_service()
        service.rate_song("up1", True, upload=True)
        service.settings["profile"] = {"accountName": "Someone else"}
        self.assertEqual(service.liked_uploads_playlist_id(), "")
        self.assertFalse(service.get_like_status("up1", upload=True)["liked"])

    def test_unlike_removes_with_the_set_video_id(self):
        service = self.make_service()
        service.rate_song("up1", True, upload=True)
        service.rate_song("up2", True, upload=True)
        self.assertEqual(service.rate_song("up2", False, upload=True), {"videoId": "up2", "liked": False})
        removes = [call for call in self.client.calls if call[0] == "remove"]
        self.assertEqual(removes, [("remove", PLAYLIST_ID, (("up2", "set2"),))])
        self.assertFalse(service.get_like_status("up2", upload=True)["liked"])
        self.assertTrue(service.get_like_status("up1", upload=True)["liked"])
        # Unliking something not in the playlist sends nothing.
        before = len(self.client.calls)
        service.rate_song("up2", False, upload=True)
        self.assertEqual([call for call in self.client.calls[before:] if call[0] in ("remove", "add", "create")], [])
        self.assertNotIn("rate", self.names())

    def test_unliking_the_created_song_reads_its_set_video_id(self):
        service = self.make_service()
        service.rate_song("up1", True, upload=True)
        service.rate_song("up1", False, upload=True)
        self.assertIn(("remove", PLAYLIST_ID, (("up1", "set1"),)), self.client.calls)

    def test_a_deleted_playlist_is_forgotten_and_made_again(self):
        service = self.make_service()
        service.rate_song("up1", True, upload=True)
        self.client.playlists.clear()
        service._liked_uploads_members_cache = None
        self.assertFalse(service.get_like_status("up1", upload=True)["liked"])
        self.assertEqual(service.liked_uploads_playlist_id(), "")
        service.rate_song("up1", True, upload=True)
        self.assertEqual(self.names().count("create"), 2)

    def test_songs_still_use_rate_song(self):
        service = self.make_service()
        service.rate_song("song1", True)
        self.assertIn(("rate", "song1"), self.client.calls)
        self.assertNotIn("create", self.names())

    def test_liked_music_shows_the_liked_uploads(self):
        service = self.make_service()
        service.rate_song("up1", True, upload=True)
        detail = service.get_detail("playlist", "LM")
        self.assertEqual([track["videoId"] for track in detail["tracks"]], ["song1", "up1"])
        self.assertTrue(detail["tracks"][1]["isUpload"])
        # A new like drops the cached Liked Music.
        service.rate_song("up2", True, upload=True)
        self.assertEqual([track["videoId"] for track in service.get_detail("playlist", "LM")["tracks"]], ["song1", "up1", "up2"])

    def test_no_cookie_or_playlist_id_in_any_log_line(self):
        service = self.make_service()
        service.settings["auth"] = {"cookie": SECRET_COOKIE}
        service.rate_song("up1", True, upload=True)
        self.client.fail_get_playlist = RuntimeError(f"HTTP 500 for {PLAYLIST_ID} with {SECRET_COOKIE}")
        service._liked_uploads_members_cache = None
        service.get_like_status("up1", upload=True)
        with self.assertRaises(RuntimeError) as raised:
            service.rate_song("up2", True, upload=True)
        self.assertNotIn(PLAYLIST_ID, str(raised.exception))
        self.assertTrue(self.lines, "the failures were logged")
        for line in self.lines:
            self.assertNotIn(PLAYLIST_ID, line)
            self.assertNotIn("very-secret", line)


class PlaybackOrderTests(Base):
    def resolve(self, video_id, upload_known):
        service = self.make_service()
        if upload_known:
            service.get_library("uploaded_tracks", 50)
        used = []

        class FakeDL:
            def __init__(self, options):
                self.options = options

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def extract_info(self, url, download=False):
                clients = self.options["extractor_args"]["youtube"]["player_client"]
                used.append((clients[0], "cookiefile" in self.options))
                return {"url": "https://rr1.googlevideo.com/audio", "ext": "m4a", "duration": 180}

        service._ensure_imports = lambda: None
        service._cookie_header = lambda: SECRET_COOKIE
        song_api_clients = []

        def song_api(clean_id, quality, headers, now, authenticated=None):
            song_api_clients.append(authenticated)
            raise RuntimeError("player response contained no direct audio URL")

        service._resolve_stream_from_song_api = song_api
        service._probe_direct_stream = lambda stream: True
        fake = types.ModuleType("yt_dlp")
        fake.YoutubeDL = FakeDL
        saved = sys.modules.get("yt_dlp")
        sys.modules["yt_dlp"] = fake
        try:
            result = service.resolve_stream(video_id)
        finally:
            if saved is not None:
                sys.modules["yt_dlp"] = saved
            else:
                sys.modules.pop("yt_dlp", None)
        return result, used, song_api_clients, service

    def test_an_upload_skips_the_cookie_less_client(self):
        result, used, song_api_clients, _ = self.resolve("up1", True)
        self.assertEqual(song_api_clients, [True], "the signed-in player response first")
        self.assertEqual(used, [("web_music", True)], "then yt-dlp with the cookies, never visionos")
        self.assertTrue(result["url"].startswith("https://"))

    def test_a_song_keeps_the_fast_cookie_less_path_first(self):
        _, used, song_api_clients, _ = self.resolve("song1", False)
        self.assertEqual(song_api_clients, [None])
        self.assertEqual(used, [("visionos", False)])

    def test_the_upload_flag_from_the_player_counts(self):
        service = self.make_service()
        self.assertFalse(service.is_upload("upZ"))
        service._resolve_stream_uncached = lambda clean_id: {"url": "https://x", "expiresAt": 0}
        service.resolve_stream("upZ", upload=True)
        self.assertTrue(service.is_upload("upZ"))

    def test_a_refused_upload_is_not_remembered_as_unavailable(self):
        service = self.make_service()
        service.get_library("uploaded_tracks", 50)

        def refuse(clean_id):
            raise RuntimeError("Private video")

        service._resolve_stream_uncached = refuse
        with self.assertRaises(RuntimeError):
            service.resolve_stream("up1")
        self.assertEqual(service._unavailable_reason("up1"), "")


if __name__ == "__main__":
    unittest.main()
