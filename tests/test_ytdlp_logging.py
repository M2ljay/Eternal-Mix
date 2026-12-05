"""yt-dlp's output never shows up as plugin errors (queue item 20, Core 3.4.8).

Core's Health reads the plugin's Decky logs and counts every line matching its ERROR pattern
(GamingMode.Services/DeckyPluginLogs.cs). yt-dlp without a logger prints "ERROR: [youtube] ..."
to stderr for each client that falls through, even when the next client plays the song, so
Health reported Awesome Mix as failing. These tests pin: yt-dlp gets a logger, nothing reaches
stderr, and the plugin's own lines about a client that gave no stream carry no level word.
"""
import contextlib
import io
from pathlib import Path
import re
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
for path in (ROOT, ROOT / "vendor"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import ytmusic_service  # noqa: E402

# Core's pattern for an error line (DeckyPluginLogs.cs, ErrorLine).
CORE_ERROR_LINE = re.compile(r"(?:\[|\b)(?:ERROR|CRITICAL|FATAL)(?:\]|:|\s+-)")


class PlainMessage(unittest.TestCase):
    def test_level_words_and_colour_codes_go(self):
        text = "\x1b[0;31mERROR:\x1b[0m [youtube] JTVkV28abcd: Sign in to confirm you're not a bot"
        plain = ytmusic_service.plain_ytdlp_message(text)
        self.assertEqual(plain, "[youtube] JTVkV28abcd: Sign in to confirm you're not a bot")
        self.assertIsNone(CORE_ERROR_LINE.search(plain))
        self.assertEqual(ytmusic_service.plain_ytdlp_message("WARNING: [youtube] x: slow"), "[youtube] x: slow")
        self.assertEqual(ytmusic_service.plain_ytdlp_message(None), "")
        self.assertLessEqual(len(ytmusic_service.plain_ytdlp_message("x" * 1000)), 400)


class Logger(unittest.TestCase):
    def test_yt_dlp_writes_nothing_to_stderr(self):
        import yt_dlp

        lines = []
        stderr, stdout = io.StringIO(), io.StringIO()
        with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(stdout):
            with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "logger": ytmusic_service.YtDlpLogger(lines.append)}) as ydl:
                ydl.report_warning("[youtube] JTVkV28abcd: falling back")
                with self.assertRaises(yt_dlp.utils.DownloadError):
                    ydl.report_error("[youtube] JTVkV28abcd: Sign in to confirm you're not a bot")
        self.assertEqual(stderr.getvalue(), "")
        self.assertEqual(stdout.getvalue(), "")
        for line in lines:
            self.assertIsNone(CORE_ERROR_LINE.search(line), line)
            self.assertNotIn("WARNING", line)

    def test_resolver_and_warm_up_pass_the_logger(self):
        source = (ROOT / "ytmusic_service.py").read_text(encoding="utf-8")
        self.assertEqual(source.count("yt_dlp.YoutubeDL("), 2)
        self.assertIn('"logger": YtDlpLogger(self._log)', source)
        self.assertIn('"no_warnings": True, "logger": YtDlpLogger(self._log)}', source)
        # A client without a stream is logged in plain words.
        self.assertIn("reason = plain_ytdlp_message(attempt_exc)", source)
        self.assertNotIn('stream attempt failed ({\',\'.join(player_clients)}): {attempt_exc}', source)

    def test_bundled_yt_dlp_is_the_recorded_release(self):
        from yt_dlp import version

        info = sorted((ROOT / "vendor").glob("yt_dlp-*.dist-info"))
        self.assertEqual(len(info), 1, info)
        self.assertEqual(info[0].name, f"yt_dlp-{version.__version__.replace('.0', '.')}.dist-info")
        self.assertIn(f"yt-dlp {version.__version__}", (ROOT / "README.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
