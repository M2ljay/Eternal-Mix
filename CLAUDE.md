# Eternal-Mix (Awesome Mix)

Decky Loader plugin for Windows (Steam Big Picture via Eternal Core / Playhub). Fork of Now Playing 2.5.2 by
LoZazaMastro, then the "Now Playing Plus" patches, renamed to Awesome Mix. Sources: YouTube Music (main, with
podcasts), Your Music (local files), Apple Music (Windows media session only).

## Build and test (all verified on Linux)

- `npm ci` then `npm run build`: translations check, strict `tsc`, rollup to `dist/index.js` (+ `.map`, committed).
- `npm test`: `node --test "tests/*.test.mjs"` and `python -m unittest discover -s tests`.
- `npm run check:python`: py_compile plus `scripts/validate-frozen-runtime.py` (re-runs `validate-runtime.py` and
  `validate-loopback.py` with stdlib modules masked, as Decky's frozen Python does).
- `node scripts/validate-steam-bundle.mjs` and `python scripts/validate-steam-ui.py --node`.
- `python scripts/package-release.py --output-dir release`: Decky installer ZIP `Eternal-Mix-<version>.zip` (top
  folder = `package.json` name, `eternal-mix`; `plugin.json` name stays `Awesome Mix`) plus its `.sha256`, and the
  project ZIP, with self-checks.
- Releases for Core: `.github/workflows/eternal-release.yml` (manual; `publish_release` creates tag `v<version>` and
  publishes the release with the ZIP and `.sha256`). Core installs and updates the plugin from the latest release.
- Offline fallback: `NP_ESBUILD=<esbuild pkg> node scripts/build-esbuild.mjs`. Its output uses `var`, which
  `validate-steam-bundle.mjs` rejects; ship rollup builds.

## Traps

- Decky loads `main.py`, a small stdlib-only entry: it runs the install check (`mix_install_check.py`) first, then
  imports the backend (`mix_backend.py`, formerly main.py; merge upstream main.py changes into it). If the backend
  cannot import or start, `main.py` serves `SafeModePlugin` (install check + reinstall only). `main.py`,
  `mix_install_check.py` and `mix_process_guard.py` may import only stdlib modules in
  `tests/decky_frozen_stdlib.txt` and nothing from the plugin (`tests/test_install_check.py` checks).
- Decky v3.3.1 on Windows stops the backend with TerminateProcess: `_unload` does not run there. Helpers must be stopped
  by `prepare_for_plugin_install` (called by `src/installHandoff.ts`) before any `utilities/install_plugin` call; never
  call that route directly.
- Release zips carry `install-manifest.json` (written by `scripts/package-release.py`, first entry; `bin/` last).
  `mix_update.verify_installer_layout` refuses a zip without a matching manifest.
- `tests/frozen_gate.py` hides every stdlib module not in `tests/decky_frozen_stdlib.txt` (`tests/test_frozen_runtime.py`,
  `scripts/validate-frozen-runtime.py` mode `decky`). A module it reports goes into `runtime_stdlib/` +
  `runtime_compat.py` + `PROVENANCE.json`.
- The version is written only in `package.json` (and mirrored by `npm` in `package-lock.json`). Backend reads it in
  `mix_identity.py`, frontend in `src/version.ts`; shown as "Vol. N" (major). `tests/test_mix_identity.py` fails on
  a hardcoded copy. A release also needs `CHANGELOG_<version>.md` (package-release.py requires it).
- Decky keys settings/data/logs by plugin **folder** name (`homebrew/settings/<folder>`), and the folder is the
  installer ZIP's top folder: `eternal-mix` since 1.2.0. Changing it moves the user's settings: extend
  `legacy_migration.py` (copy-only, never overwrites, marker `.eternal-mix-migration.json`) instead. It copies the
  old `Awesome Mix` folders (or the `Now Playing Plus` settings allow-list) once.
- New top-level Python modules must be added to `runtime_names` in `scripts/package-release.py`, to
  `package-win.ps1` and to `check:python` in `package.json`, or the installed plugin fails to import them.
- Decky's Windows Python lacks some stdlib modules; `runtime_compat.py` + `runtime_stdlib/` provide fallbacks.
  Import new stdlib modules only after checking `validate-frozen-runtime.py`.
- localStorage keys keep the upstream `nowPlaying` prefix on purpose: podcast resume, speed, volumes and theme
  carry over from Now Playing Plus without migration. Temp-folder files (`NowPlaying-*`) and the log name
  `NowPlaying.log` are also unchanged.
- Self-update (`mix_update.py`, `src/updatePanel.tsx`) is off under Eternal Core (`core_manages_updates`: HKCU
  uninstall key `Playhub` with publisher `Eternal`; check answers `managedBy: "core"`, prepare refuses
  `managed_by_core`): Core is the updater. Without Core it reads only the `release` branch of M2ljay/Eternal-Mix
  (`awesome-mix.zip` + `update.json`, built by `scripts/make-update-release.py`) and installs through Decky's
  `utilities/install_plugin` with the name `Awesome Mix`. Decky extracts the zip as is, so its top folder must stay
  `eternal-mix` (the layout check refuses anything else). Only `X.Y.Z` versions are offered.
- GitHub push protection flags AWS-looking constants in `vendor/yt_dlp/extractor/shahid.py` (public yt-dlp code,
  upstream commit a6e033b). Do not rewrite upstream history to hide them.
- `bin/MediaBridge.exe` (~89 MB) has no source in this repo (upstream binary). `AppVolumeBridge/` is source only
  and is not shipped.

## Conventions

- Keep LICENSE (MIT, LoZazaMastro), NOTICE and the credit "Based on Now Playing by Andrea Sgarro (LoZazaMastro)" in
  the README and both settings views.
- Upstream remote: `upstream` = LoZazaMastro/Now-Playing. Merge upstream releases; do not rebase published history.
- Every backend method called from `src/python.ts` must exist in `main.py` (`tests/test_callable_parity.py`).
- Do not reintroduce Spotify, TIDAL, Deezer, Amazon Music or SoundCloud (tests check for them).
