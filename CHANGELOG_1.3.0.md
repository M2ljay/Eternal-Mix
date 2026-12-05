Awesome Mix 1.3.0

Now Playing comes first
- Quick Access opens on a Now Playing card that fills about half the panel: a large cover with rounded corners, three crimson bars beside "Now playing" that move while music plays, the title and artist, a progress bar you can seek with left and right, Previous / Play-Pause / Next (shuffle and repeat quieter at the ends) and the Music volume slider right under them.
- The full-screen pages of YouTube Music and Your Music show the same card on the left, and the Music volume is the same in Quick Access and on the page.
- The fullscreen button in the player and the Big Picture row at the bottom of the panel are gone. Press A on the cover to open the full-screen page (Your Music: the cover opens the album, Y the full-screen page); on the full-screen page, A on the cover opens the visualizer and Y the album.

One row of tabs, Settings included
- Under the player: Speed Dial, Search, Library, Podcasts and Settings, side by side, in Quick Access and on the full-screen page (L1 / R1 there). Settings opens in place like the other tabs instead of a page you had to back out of.
- Your Music's full-screen page has the same layout with its own tabs: Home, Search, Library, Queue and Settings. The queue is a tab now instead of a button that unfolded it under the player. Apple Music keeps its two tabs in Quick Access (the app and Settings).
- Speed Dial is smaller in Quick Access (3 by 2 under the player) and roomy on the full-screen page (5 by 2 cards).
- Search shows Recent music (the songs you played here, newest first) before you type, for YouTube Music (with your recent searches) and on Your Music's full-screen page.

Core's look
- Core crimson and platinum, rounded corners (cards and art 10 px, buttons and rows 9 px), and Core's crimson pill toggles for every on/off setting.

YouTube playback
- The bundled yt-dlp is now 2026.11.23 (from PyPI, unchanged; wheel SHA-256 e9188e0c559905f7ee05acc1ba0b6fb3f310e7565bf6dea5f62b5300e0775e35).
- When one way of getting a song does not work and the next one does, it is no longer written to the log as an error, so Core's Health no longer counts it against Awesome Mix. yt-dlp's own messages go to Awesome Mix's log as plain notes instead of the plugin's error output.
