"""The one-time copy of the "Awesome Mix" (or "Now Playing Plus") folders into eternal-mix's folders."""
import ast
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import legacy_migration  # noqa: E402


class LegacyMigrationTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="eternal-mix-migration-")
        self.home = Path(self._tmp.name) / "homebrew"
        self.new = {kind: self.home / kind / "eternal-mix" for kind in legacy_migration.KINDS}
        self.logs = []

    def tearDown(self):
        self._tmp.cleanup()

    def old(self, kind, folder="Awesome Mix"):
        return self.home / kind / folder

    def write(self, path, content="x"):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    def run_migration(self, **kwargs):
        return legacy_migration.migrate_legacy_folders(
            str(self.new["settings"]), str(self.new["data"]), str(self.new["logs"]), log=self.logs.append, **kwargs)

    def marker(self):
        return json.loads((self.new["settings"] / legacy_migration.MARKER_NAME).read_text(encoding="utf-8"))

    def files(self, root):
        return {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()}

    def snapshot(self):
        return {str(p): p.read_bytes() for p in self.home.rglob("*") if p.is_file() and "eternal-mix" not in p.parts}

    def seed_awesome_mix(self):
        settings = self.old("settings")
        self.write(settings / "youtube-music.json", '{"auth": "secret-headers"}')
        self.write(settings / "youtube-music-speed-dial-pins.json", "[]")
        self.write(settings / "artist-background-providers.json", '{"fanart": "secret-key"}')
        self.write(settings / "local-music-covers" / "a" / "b.jpg", "img")
        self.write(settings / "youtube-music-browser-profile" / "Default" / "Cookies", "cookies")
        self.write(settings / "youtube-music-response-cache" / "r.json", "{}")
        self.write(settings / legacy_migration.PREVIOUS_MARKER_NAME, "{}")
        self.write(self.old("data") / "plugin-update" / "state.json", "{}")
        self.write(self.old("logs") / "NowPlaying.log", "old log")

    def test_fresh_install_writes_none_and_runs_once(self):
        result = self.run_migration()
        self.assertEqual(result["status"], "none")
        self.assertEqual(self.marker()["status"], "none")
        self.assertEqual(self.run_migration()["status"], "already")

    def test_copies_awesome_mix_once_and_leaves_it_untouched(self):
        self.seed_awesome_mix()
        self.write(self.new["logs"] / "decky.log", "new log")
        before = self.snapshot()
        result = self.run_migration()
        self.assertEqual(result["status"], "done")
        self.assertEqual(result["sources"], {"settings": "Awesome Mix", "data": "Awesome Mix", "logs": "Awesome Mix"})
        self.assertEqual(self.files(self.new["settings"]), {
            "youtube-music.json", "youtube-music-speed-dial-pins.json", "artist-background-providers.json",
            "local-music-covers/a/b.jpg", legacy_migration.MARKER_NAME})
        self.assertEqual((self.new["settings"] / "youtube-music.json").read_text(encoding="utf-8"), '{"auth": "secret-headers"}')
        self.assertFalse(self.new["data"].exists() and self.files(self.new["data"]), "update downloads are not copied")
        self.assertEqual(self.files(self.new["logs"]), {"decky.log", "NowPlaying.log"})
        self.assertEqual(self.snapshot(), before, "the old folders must not change")
        self.assertEqual(self.marker()["status"], "done")
        self.assertFalse(any("secret" in line for line in self.logs), "file contents are never logged")
        self.write(self.old("settings") / "late.json", "{}")
        self.assertEqual(self.run_migration()["status"], "already")
        self.assertFalse((self.new["settings"] / "late.json").exists())

    def test_newer_data_in_the_new_folder_wins(self):
        self.seed_awesome_mix()
        self.write(self.new["settings"] / "youtube-music.json", "new")
        result = self.run_migration()
        self.assertEqual(result["status"], "done")
        self.assertEqual(result["skipped"], {"settings": "new folder not empty"})
        self.assertEqual((self.new["settings"] / "youtube-music.json").read_text(encoding="utf-8"), "new")
        self.assertFalse((self.new["settings"] / "local-music-covers").exists())

    def test_now_playing_plus_settings_use_the_allow_list(self):
        settings = self.old("settings", "Now Playing Plus")
        for name in ("youtube-music.json", "local-music.json", "source-behavior.json",
                     "artist-background-providers.json", "local-music-covers/a/b.jpg",
                     "youtube-music-artist-backgrounds/c.jpg"):
            self.write(settings / name, name)
        for name in ("spotify-plus.json", "spotify-api-cache/x.json", "youtube-music-browser-profile/Default/Cookies",
                     "youtube-music.json.tmp", "youtube-music-response-cache/r.json", "something-else.json"):
            self.write(settings / name)
        self.write(self.old("logs", "Now Playing Plus") / "NowPlaying.log", "npp log")
        result = self.run_migration()
        self.assertEqual(result["status"], "done")
        self.assertEqual(result["sources"], {"settings": "Now Playing Plus"})
        self.assertEqual(self.files(self.new["settings"]), {
            "youtube-music.json", "local-music.json", "source-behavior.json", "artist-background-providers.json",
            "local-music-covers/a/b.jpg", "youtube-music-artist-backgrounds/c.jpg", legacy_migration.MARKER_NAME})
        self.assertFalse(self.new["logs"].exists(), "Now Playing Plus logs are not copied")

    def test_awesome_mix_wins_over_now_playing_plus(self):
        self.seed_awesome_mix()
        self.write(self.old("settings", "Now Playing Plus") / "local-music.json", "npp")
        result = self.run_migration()
        self.assertEqual(result["sources"]["settings"], "Awesome Mix")
        self.assertFalse((self.new["settings"] / "local-music.json").exists())

    def test_errors_are_reported_not_raised_and_retried_next_start(self):
        self.seed_awesome_mix()

        def failing(kind, source, target):
            if kind == "settings":
                raise PermissionError("in use")
            return legacy_migration._copy_kind(kind, source, target)

        result = self.run_migration(copy_kind=failing)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["errors"], {"settings": "PermissionError"})
        self.assertEqual(self.marker()["status"], "partial")
        result = self.run_migration()
        self.assertEqual(result["status"], "done")
        self.assertEqual(result["copied"], {"settings": 4})
        self.assertTrue((self.new["settings"] / "youtube-music.json").is_file())

    def test_does_not_migrate_from_itself(self):
        self.new["settings"].mkdir(parents=True)
        result = legacy_migration.migrate_legacy_folders(
            str(self.new["settings"]), "", "", legacy_names=("eternal-mix",))
        self.assertEqual(result["status"], "none")

    def test_unexpected_error_never_raises(self):
        self.seed_awesome_mix()
        self.write(self.new["settings"], "not a folder")
        self.assertIn(self.run_migration()["status"], ("error", "partial"))

    @unittest.skipIf(os.name == "nt", "symbolic links need privileges on Windows")
    def test_symbolic_links_are_not_followed(self):
        self.seed_awesome_mix()
        outside = self.write(Path(self._tmp.name) / "outside" / "private.txt", "private")
        os.symlink(outside.parent, self.old("settings") / "linked")
        self.assertEqual(self.run_migration()["status"], "done")
        self.assertFalse((self.new["settings"] / "linked").exists())

    def test_module_imports_only_the_standard_library(self):
        tree = ast.parse((ROOT / "legacy_migration.py").read_text(encoding="utf-8"))
        modules = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                modules.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                modules.add(node.module.split(".")[0])
        self.assertLessEqual(modules, {"__future__", "json", "os", "shutil", "time", "typing"})


if __name__ == "__main__":
    unittest.main()
