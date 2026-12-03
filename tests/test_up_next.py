"""YouTube Music "Up next": a picked song continues with its radio, without end (ytmusic_service.get_up_next)."""
import copy
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import ytmusic_service  # noqa: E402


def watch_track(video_id, title=None, **extra):
    """One entry of a get_watch_playlist answer, as ytmusicapi returns it."""
    value = {"videoId": video_id, "title": title or f"Song {video_id}", "length": "3:30",
             "artists": [{"name": "Artist", "id": "UCartist"}], "thumbnail": [], "likeStatus": "INDIFFERENT"}
    value.update(extra)
    return value


class FakeWatchClient:
    """get_watch_playlist answers from `answers` keyed by playlistId (a callable or a dict)."""

    def __init__(self, log, answers):
        self.log = log
        self.answers = answers

    def get_watch_playlist(self, videoId=None, playlistId=None, limit=25, radio=False, shuffle=False):
        self.log.append((videoId, playlistId, radio))
        answer = self.answers(videoId, playlistId, radio) if callable(self.answers) else self.answers.get(playlistId)
        if isinstance(answer, Exception):
            raise answer
        return copy.deepcopy(answer) if answer is not None else {"tracks": [], "playlistId": playlistId}


def endless_radio(seed):
    """A song radio that, like YouTube Music's, answers a window starting at the asked song."""
    order = [seed] + [f"radio{index:06d}" for index in range(1, 2000)]

    def answer(video_id, playlist_id, radio):
        start = order.index(video_id) if video_id in order else 0
        return {"playlistId": "RDAMVM" + seed, "tracks": [watch_track(entry) for entry in order[start:start + 50]]}
    return answer


class UpNextServiceTests(unittest.TestCase):
    def make_service(self, answers):
        work = tempfile.mkdtemp(prefix="mix-up-next-test-")
        self.addCleanup(shutil.rmtree, work, True)
        service = ytmusic_service.YouTubeMusicService(work, str(ROOT / "vendor"), lambda line: None)
        log = []
        service._independent_client_for_request = lambda authenticated=None: FakeWatchClient(log, answers)
        return service, log

    def test_a_picked_song_gets_its_radio_after_it(self):
        service, log = self.make_service(endless_radio("pickedSong1"))
        result = service.get_up_next({"videoId": "pickedSong1", "playlistId": "RDAMVMpickedSong1", "exclude": ["pickedSong1"]})
        self.assertEqual(log[0], ("pickedSong1", "RDAMVMpickedSong1", False))
        ids = [track["videoId"] for track in result["tracks"]]
        self.assertEqual(len(ids), 49)
        self.assertNotIn("pickedSong1", ids)  # already playing: the radio follows it
        self.assertEqual(ids[0], "radio000001")
        self.assertEqual(result["playlistId"], "RDAMVMpickedSong1")
        self.assertTrue(all(track["type"] == "track" and track["sourceKey"] == "youtubeMusic" for track in result["tracks"]))

    def test_it_never_runs_dry(self):
        # Simulate a long session: every time the queue runs low, ask again from its last song.
        service, log = self.make_service(endless_radio("pickedSong1"))
        queue = ["pickedSong1"]
        for _ in range(10):
            result = service.get_up_next({"videoId": queue[-1], "playlistId": "RDAMVMpickedSong1", "exclude": queue})
            self.assertTrue(result["tracks"])
            queue += [track["videoId"] for track in result["tracks"]]
        self.assertEqual(len(queue), len(set(queue)))
        self.assertGreater(len(queue), 400)

    def test_an_album_continues_with_its_radio(self):
        service, log = self.make_service({"OLAKalbum": {"playlistId": "RDAMPLOLAKalbum", "tracks": [
            watch_track("albumTrack1"), watch_track("albumTrack2"), watch_track("other00001")]}})
        result = service.get_up_next({"videoId": "albumTrack2", "playlistId": "OLAKalbum", "radio": True,
                                      "exclude": ["albumTrack1", "albumTrack2"]})
        self.assertEqual(log, [("albumTrack2", "OLAKalbum", True)])
        self.assertEqual([track["videoId"] for track in result["tracks"]], ["other00001"])
        self.assertEqual(result["playlistId"], "RDAMPLOLAKalbum")

    def test_falls_back_to_the_last_songs_radio(self):
        service, log = self.make_service({
            "PLdone": {"playlistId": "PLdone", "tracks": [watch_track("seen000001")]},
            "RDAMVMseen000001": {"playlistId": "RDAMVMseen000001", "tracks": [watch_track("seen000001"), watch_track("fresh00001")]},
        })
        result = service.get_up_next({"videoId": "seen000001", "playlistId": "VLPLdone", "exclude": ["seen000001"]})
        self.assertEqual(log, [("seen000001", "PLdone", False), ("seen000001", "RDAMVMseen000001", False)])
        self.assertEqual([track["videoId"] for track in result["tracks"]], ["fresh00001"])

    def test_errors_and_empty_answers_give_nothing(self):
        service, log = self.make_service({"RDAMVMsong000001": RuntimeError("offline")})
        self.assertEqual(service.get_up_next({"videoId": "song000001", "exclude": []})["tracks"], [])
        with self.assertRaises(RuntimeError):
            service.get_up_next({})

    def test_unplayable_and_episodes_are_left_out(self):
        service, log = self.make_service({"RDAMVMsong000001": {"playlistId": "RDAMVMsong000001", "tracks": [
            watch_track("song000001"), watch_track("greyed0001", isAvailable=False),
            watch_track("episode001", videoType="MUSIC_VIDEO_TYPE_PODCAST_EPISODE"), watch_track("failed0001"),
            watch_track("good000001")]}})
        service._unavailable["failed0001"] = {"reason": "private", "until": ytmusic_service.time.time() + 3600}
        result = service.get_up_next({"videoId": "song000001", "exclude": ["song000001"]})
        self.assertEqual([track["videoId"] for track in result["tracks"]], ["good000001"])

    def test_album_detail_carries_its_watch_playlist(self):
        service, _log = self.make_service({})

        class AlbumClient:
            def get_album(self, browse_id):
                return {"title": "Album", "audioPlaylistId": "OLAKalbum", "artists": [], "thumbnails": [],
                        "tracks": [watch_track("albumTrack1")]}
        service._client_for_request = lambda *args, **kwargs: AlbumClient()
        detail = service.get_detail("album", "MPREalbum")
        self.assertEqual(detail["item"]["playlistId"], "OLAKalbum")


class UpNextWiringTests(unittest.TestCase):
    def test_callable_and_frontend_wiring(self):
        backend = (ROOT / "mix_backend.py").read_text(encoding="utf-8")
        self.assertIn("async def youtube_music_get_up_next(", backend)
        python_ts = (ROOT / "src" / "python.ts").read_text(encoding="utf-8")
        self.assertIn('"youtube_music_get_up_next"', python_ts)
        ytm = (ROOT / "src" / "youtubeMusic.tsx").read_text(encoding="utf-8")
        # The bug: a single picked song was queued alone, so playback stopped after it.
        self.assertNotIn("void playItems([item]);", ytm)
        self.assertEqual(ytm.count('playItems([item], 0, "song")'), 2)  # Quick Access and full screen
        self.assertIn('playItems(tracks, index, "song")', ytm)  # full-screen search songs
        self.assertIn('key === "tracks" ? "song" : "list"', ytm)  # Quick Access search songs
        self.assertIn("createUpNext(plan.context, fetchUpNext)", ytm)
        audio = (ROOT / "src" / "localAudio.ts").read_text(encoding="utf-8")
        self.assertIn("this.maybeTopUp();", audio)
        self.assertIn("await this.topUpQueue()", audio)


if __name__ == "__main__":
    unittest.main()
