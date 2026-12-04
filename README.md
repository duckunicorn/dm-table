# DM Table

Your own soundboard for D&D. You run the music, ambience and sound effects from a DM screen. Players join on their phone or laptop with a 4-letter code and hear whatever you play, live and in sync.

It's a static site, so it runs on GitHub Pages for free with no server. Your DM screen is the host: players' browsers connect straight to it. A free public service (PeerJS) only helps the browsers find each other.

## Running a session

1. Open the site and click **Open my DM screen**. Your code stays the same on this browser.
2. Give players the code, or click **Copy join link** and send them the link.
3. Each player taps **Turn on sound and join** once. Browsers block audio until you tap.
4. **Keep your DM screen tab open** during the session. If you close it, players hear silence until you open it again, and then they reconnect on their own.

### DM screen

- **Music**: click a track to crossfade to it. You can pause, restart, loop, set the volume and choose the fade length. Late joiners come in at the right point in the song.
- **Ambience**: layer loops (rain + wind + fire) with separate volumes.
- **Random sounds**: sound effects that play now and then (every 20–90 seconds, say), like thunder in a storm or wolves at night. Each repeat varies a little in volume. They're saved with scenes, and **Stop all** stops them.
- **Sound effects**: buttons. Keys **1–9 and 0** fire the first ten, **Space** pauses the music and **Esc** fades everything out.
- **Scenes**: save the current mix and bring it back with one click.
- **Read-aloud**: put text full-screen on every player's device.
- **Show track names**: switch it off so players don't see "Boss Battle Theme" early.
- **Players**: a green dot means that player's sound is on.
- **Hear it here**: switch it off if you're at the same table as your players.

## Handouts & messages tab

- **Handouts:** drop, paste or choose pictures (maps, NPC portraits, letters, items) and give each a name and description. Search them by either. **Show to players** pops the picture up on everyone's screen, or on one player's. Players can zoom in, close it, and reopen anything you've shown from a strip of thumbnails. **Hide from players** takes it away. The description is for you and the AI; players only see it if you tick **Show the description**. Big photos are shrunk to 2000 pixels so they arrive quickly. Handouts stay in this browser, per campaign.
- **Messages:** send a line to everyone, or **whisper** it to one player. It pops up on their screen, and the others never see it.

## Recording (for a podcast)

- **Sources:** tick **Ask players to share their mics** and each player gets a card asking whether to share their microphone (they can say no, mute themselves or stop any time). Add your own mic, and **Record the table's sound** to capture the soundboard, effects and any live share.
- **Mixer:** each source has a level meter, **Mute**, **Volume**, **Listen** (hear it on your speakers) and a filter: *Cut rumble*, *Podcast voice* (rumble cut, leveling and a little clarity) or *Podcast voice + gate* (also silences the mic between words). A safety limiter stops shouts from distorting.
- **Recording:** every source is recorded as its **own track**, plus a **full mix**. **Mark moment** (or the **M** key) drops a labelled marker for editing later. Players always see a **Recording** notice while it runs.
- **Studio tracks:** players who share their mic also record themselves in better quality on their own device and send that file when you stop. Use it in place of their live track if it sounds better. Players should keep the page open until it says it arrived; they can also save a copy.
- **Recordings** are saved in your browser while they record, so a crash loses only a few seconds. Download each track, or **Download all (.zip)** with a `timeline.txt` (where each track starts), the markers as Audacity labels, and a chapters list. Files are WebM/Opus, which Audacity, Reaper, Descript and most editors open. Download soon: clearing browsing data deletes them.
- Ask everyone before you publish. Music from Spotify or most commercial tracks can't go into a published podcast, so use music you have the rights to.

## Campaigns and one-shots

Use the **Playing** menu at the top of the DM screen to switch between campaigns and one-shots, or to add, rename or delete them. Each one has its own notes, saved scenes and assistant chat. Your sound library is shared between them.

## Notes & AI tab

The DM screen has a second tab for campaign notes and an assistant. Switching tabs doesn't stop the music.

- **Notes:** NPCs, locations, factions, quests, lore, items and session recaps. Markdown works, and `[[Note Title]]` links one note to another (clicking a link to a note that doesn't exist yet creates it). Notes save automatically **in this browser only**, so use **Back up** now and then. **Restore** loads a backup on another device.
- **Import…** brings in notes you've already written:
  - Word (.docx), PDF, Markdown, plain text and HTML files.
  - A whole folder, such as an Obsidian vault. Tags and `[[links]]` are kept.
  - A Notion export (.zip).
  - Google Docs: use File → Download → .docx, or copy and paste.
  - Text pasted from anywhere.
  - Long documents are split into one note per heading, and categories are guessed from folder names and headings. You can check and change everything before it's saved.
  - PDFs: bigger text is treated as headings, and repeating page headers, footers and page numbers are removed. Scanned PDFs (pictures of pages) have no text to read, so run them through OCR first. Tables and multi-column layouts may come out in a slightly odd order, so check the preview.
- **Look up (no AI, no key):** searches your own notes and handouts first, then the official 5e SRD (2014 and 2024 rules) for monsters, spells, items and rules, with a formatted stat card. Stat blocks you paste into notes from books you own show up here too. SRD data comes from [Open5e](https://open5e.com).
- **🎲 NPC:** makes up an NPC on the spot (name, ancestry, job, looks, personality, mannerism, voice, wants, flaw and a secret), no key needed. Save it as a note, roll another (pick an ancestry if you like), or have the AI flesh it out.
- **Ask AI:** a Gemini assistant that searches your notes and the SRD to answer questions ("stat block for a bandit captain", "how does grappling work?", "what do my notes say about the Black Lantern?"). It can also search your handouts by name and description, and write notes when you ask. Each change it makes has an Undo button.
  - Get a free API key at <https://aistudio.google.com/apikey> and paste it under ⚙. It's stored in this browser only and sent directly to Google.
  - When you ask something, the notes the assistant reads are sent to Google. On the free tier, Google may use them to improve its products.
- **Xanathar's, Tasha's and other books:** these are copyrighted and not part of the free SRD, so the site can't include them, and the assistant won't make up their contents. Lookups include a **Search D&D Beyond** link that opens your purchased copy there.

## Live audio (Pocket Bard and other apps)

**Live audio** on the Soundboard tab streams sound from another app to every player, mixed with the soundboard. Late joiners hear it too.

- **Share a tab, window or screen…** (Chrome or Edge on a computer). Pick the tab or app and switch on *Share tab audio*. On Windows, sharing your entire screen with *Share system audio* sends everything you hear.
- **Use input** sends an audio input instead, such as a phone running Pocket Bard plugged into your computer's line-in or an audio interface.
- Pocket Bard says its music is fine to use in streams. Check the terms of any other app before sharing its audio.

## Spotify

**Control your own Spotify from the DM screen** (needs Spotify Premium):

1. Go to [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), log in and click **Create app**. Any name works.
2. Under **Redirect URIs** add `https://duckunicorn.github.io/dm-table/spotify-callback.html` (the ⚙ in the Spotify panel shows the exact address to copy).
3. Tick **Web API**, save, and paste the app's **Client ID** into the Spotify panel. Click **Connect Spotify**.

Then you can play, pause, skip, shuffle, change volume, fade out, switch which device is playing (computer, phone, speaker), browse your playlists and search Spotify. Open a playlist or album (☰) to pick one song, and tap ☆ to pin songs, playlists or albums to the **Pinned** list for the current campaign, so the boss theme is one click away. Spotify only lists the songs of playlists you made or collaborate on; search finds any song. Saved scenes remember the Spotify playlist that was playing and start it again, and **Stop all** fades Spotify out too. Your Client ID and sign-in stay in your browser. Apps in Spotify's development mode work for up to 5 Spotify accounts you add under **User Management**; your own account works automatically.

Spotify's terms don't allow rebroadcasting, so DM Table doesn't stream Spotify audio to players. For remote players, use **For players** (or **Show to players too**): the playlist, album or track link appears on every player's screen to play on their own account. It won't be perfectly in sync. For an in-person game, just play Spotify on your speakers.

## Adding sounds: two ways

**From the DM screen (private):** drop files on **Add sounds**. They're saved in your browser on that device, and players receive them over the connection when you play them. They're never published on the website. This is the best option for music you don't own the rights to share.

**On the website (for everyone, on any device):** add files to the `sounds/music`, `sounds/ambience` or `sounds/sfx` folders of this repo. On github.com you can drag them into the folder with "Add file → Upload files", or use the link on the DM screen. The site rebuilds itself within a minute or two. Subfolders show up as groups, and the file name becomes the button name. Anyone with the site link can download these files, so only upload sounds you're allowed to share.

The repo starts with no sounds. Add your own either way.

MP3 and M4A work on every device. GitHub refuses files over 100 MB, and smaller files load faster for players anyway.

## One-time GitHub Pages setup

1. Push this folder to a public GitHub repo.
2. In the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Wait for the "Deploy to GitHub Pages" run on the **Actions** tab. The site is then at `https://<your-username>.github.io/<repo-name>/`.

## Good to know

- Some very locked-down networks (some school or office Wi-Fi) block direct browser connections. The PeerJS service includes relay servers that usually get around this. If someone still can't connect, have them switch to mobile data.
- On iPhones the sound can stop when the screen locks. "Keep screen on" is on by default to prevent that, and tapping anywhere on the page brings the sound back.
- If the public PeerJS service is ever down, you can run your own and enter its address in `config.js`.
- To try it on your own computer, run `npx serve .` (or any static server) in this folder and open the address it prints.
