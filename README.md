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
- **Scenes**: save the current mix (music, ambience, random sounds and weather) and bring it back with one click.
- **Weather & screen**: put rain, a thunderstorm, snow, fog, embers, falling ash, falling leaves or magic sparkles over the players' screens, with a strength slider, darkness (with an optional torchlight flicker) and a colour tint. **Moments** are one-off effects everyone sees at once: lightning (optionally followed by a thunder sound), a screen shake, a red "hit" flash and a magic glow. In a thunderstorm, lightning can strike on its own now and then. A small preview shows what players see. Players can switch effects off on their own screen, and devices set to reduce motion get a calmer version.
- **Look of this campaign**: pick a theme (Tavern, Dungeon, Forest, Arcane, Infernal, Frost or a light Parchment) and an accent colour. It changes your screen and the players' screens, and each campaign keeps its own.
- **Read-aloud**: put text full-screen on every player's device.
- **Show track names**: switch it off so players don't see "Boss Battle Theme" early.
- **Players**: a green dot means that player's sound is on.
- **Hear it here**: switch it off if you're at the same table as your players.

## Run sheet tab

Plan the session as a list of **beats** ("Arrival at Saltmarsh", "Ambush at the bridge"). Each beat can hold:

- a **scene** to set (music, ambience, random sounds and weather),
- a **handout** to show,
- **read-aloud** text (shown big for you, and optionally on players' screens),
- your **notes** for that part (DCs, tactics, secrets) and **linked notes** (NPCs, places) you can open with one click,
- a **planned time**.

During play, press **Go** on a beat (or **N** for the next one) and the scene, handout and read-aloud all happen at once. If you're recording, it also marks a chapter. A bar under the tabs shows the current beat, its timer and the next beat on every tab. Finished beats are ticked off with the time they took. **Import from a note** turns a note's headings into beats: lines starting with `>` become read-aloud text and `[[links]]` become linked notes. Keep as many run sheets as you like; each campaign has its own.

**Plan with AI:** chat with Gemini about the next session ("the party reaches the village, I want a mystery at the inn and one fight, we play 3 hours"). It reads your notes, party, scenes and handouts, and writes the beats straight onto a run sheet: read-aloud text, notes with DCs and NPC motives, matching scenes and handouts, and ideas for sounds or handouts you don't have yet. Keep chatting to change the plan ("cut the inn", "make the fight harder"); each change has **Undo**, and edits you make by hand are kept in mind.

**Use another AI:** copy the prompt it gives you into ChatGPT, Claude or any other AI. The prompt describes your game (notes, party, scenes, handouts) and the exact format DM Table needs. Plan there, then paste the AI's final answer back and press **Make beats**. Plain Markdown headings work too.

## Party tab

- **Characters from D&D Beyond:** paste each player's character link. The panel shows HP (and temporary HP), conditions, languages, resistances and death saves, read from their sheet every few seconds. Each character must be set to **Public** on D&D Beyond (Character Settings → Character Privacy). Characters without D&D Beyond can be added by hand, and their HP is tracked here.
- **Linking players:** pick which player plays each character (it links automatically if they join with the character's name). Linked players see their character's HP and conditions at the top of their screen.
- **HP checks:** when you announce damage, healing or temporary HP, the panel works out what the sheet should say (temporary HP first, resistances halved, immunities ignored) and watches for the player to update it. If their sheet doesn't match after a minute, they get a reminder that explains the numbers. **Sheet is right** dismisses a check.
- **Conditions** you announce are tracked here (sheets can't be written to), next to any the player set on their own sheet (marked ⓓ).

### Voice commands

Talk to the players as usual and the party follows along: "Cass, Rudy, but not Martin, you're frightened", "everyone takes 12 fire damage, half if you saved", "Milo, you're no longer prone", "Rudy gets 8 temporary hit points", "Milo, you heal to full", "Cass, you're at 1 hit point", "scratch that".

- **Hands-free** listens all the time. Hold the key (` by default, changeable) or the **Hold to ignore** button while you joke or go off-topic: nothing you say then is acted on. **Push-to-talk** only listens while you hold it.
- **Do it right away** applies changes at once (each has **Undo**); **Suggest it** waits for you to confirm.
- Players hear everything as normal and nothing is cut from the recording.
- Add nicknames under **Also called** so it knows who "Cass" is. You can also type a command instead of saying it.
- Speech is cut at natural pauses and sent to Google Gemini (Flash-Lite) with your API key. Keys only work while the DM tab is in front.

### Voice cues

On the Soundboard, **Voice cues** play something when you say a trigger phrase: "roll initiative" starts your combat scene, "the fight is over" stops the music, "you enter the tavern" starts the tavern track. A cue can play a scene, music, ambience, a sound effect, a Spotify playlist or a screen effect, or stop the music. Separate several phrases with commas. It uses the words voice listening already hears (no extra Gemini use), each cue waits 30 seconds before it can play again, and holding the ignore key keeps it quiet.

### The D&D Beyond relay

D&D Beyond doesn't let web pages read character sheets, so the DM screen reads them through a tiny Cloudflare Worker (free). The code is in `relay/worker.js`: it only fetches public sheets and only answers your site. To set one up: in the Cloudflare dashboard, go to Workers & Pages → Create → Start with Hello World, deploy it, choose **Edit code**, replace the code with `relay/worker.js` (change the site address at the top if yours differs), deploy, and paste the Worker's address into **Party → D&D Beyond connection**.

## Handouts & puzzles tab

- **Handouts:** drop, paste or choose pictures (maps, NPC portraits, letters, items) and give each a name and description. Search them by either. **Show to players** pops the picture up on everyone's screen, or on one player's. Players can zoom in, close it, and reopen anything you've shown from a strip of thumbnails. **Hide from players** takes it away. The description is for you and the AI; players only see it if you tick **Show the description**. Big photos are shrunk to 2000 pixels so they arrive quickly. Handouts stay in this browser, per campaign.
- **Messages:** send a line to everyone, or **whisper** it to one player. It pops up on their screen, and the others never see it.
- **Writing in other languages:** letters, inscriptions and notes in Elvish, Dwarvish, Draconic, Infernal, Thieves' Cant and more. Players whose character speaks the language (from D&D Beyond, or ticked by you) read the text; everyone else sees it written in the language's script, and the real words never reach their device. Tick a player later (after Comprehend Languages or a good check) and their copy turns readable.
- **Puzzles:** riddles (typed answers, forgiving about wording), combination locks (numbers, letters, runes, elements, moon phases or colours), put-in-order puzzles and "light the runes" grids. The party solves them together on their screens while you watch attempts live, send hints, reset or solve it for them. Answers never leave your screen. Solving one sets off a magic flash and, if you're recording, marks a highlight.

## Recording (for a podcast)

- **Sources:** tick **Ask players to share their mics** and each player gets a card asking whether to share their microphone (they can say no, mute themselves or stop any time). Add your own mic, and **Record the table's sound** to capture sound effects, ambience, soundboard music and any live share, each as its own track.
- **Mic check:** before you start, **Run mic check** asks everyone to say a sentence, stay quiet, then plays a short tone. Each mic gets a verdict: too quiet, distorting, noisy room, or speakers leaking into the mic.
- **Recording:** every source is its **own track**, plus a **full mix** and a **mix without music**, so you can lay copyright-free music under it later. Players always see a **Recording** notice while it runs.
- **Off the record:** the button in the top bar (or **O**) silences every track until you press it again, for breaks and table talk. Players see "Off the record", and the gap is marked as a cut.
- **Markers:** **★ Highlight** (H) for clip-worthy moments, **§ Chapter** (C), **✂ Cut** (X, press again where the cut ends) and plain markers (M). Changing scene adds a chapter automatically, and every music change (soundboard and Spotify) goes into a **music log**. **Undo last marker** fixes a mis-press.
- **Studio tracks:** players who share their mic also record themselves in better quality on their own device and send that file when you stop. Use it in place of their live track if it sounds better. Players should keep the page open until it says it arrived.
- **Save to a folder:** in Chrome, Edge or Opera, **Choose folder…** and each session is written into its own subfolder while you record, with a copy in the browser as backup (untick **Also keep a copy in this browser** to free the space once it's safely saved). Otherwise recordings stay in the browser until you download them; clearing browsing data deletes them.
- **Exports:** **Download all (.zip)** or the folder contains every track, `timeline.txt` (where each track starts), markers and cuts as Audacity labels (File → Import → Labels), `chapters.txt`, a CSV of every marker, and the music log. Files are WebM/Opus, which Audacity, Reaper, Descript and most editors open.
- **Players on phones and tablets:** sharing the mic from a web page switches a phone or tablet into call audio, so the music sounds flat until they stop. They can tap **Use my recorder app instead**: they record with Samsung Voice Recorder, Voice Memos or similar, tap **I started recording** (a short beep marks the moment), and send the file when you stop. It arrives as their "(recorder app)" track, and the timeline says where the beep is so you can line it up. Parts said off the record aren't silenced in these files.
- **Transcribe as I go:** with a Gemini key, each 5-minute stretch is transcribed in the background while you play (voice commands go first), so the transcript is ready when you stop. When voice commands were listening, your own lines are reused rather than sent twice.
- **Transcript, show notes and recap:** with a Gemini key, **Make transcript** sends each speaker's speech (silences trimmed) to Gemini and builds a transcript with names and times. **Show notes & recap** then writes title ideas, a summary, chapters, memorable quotes, clip ideas, loose threads and a "Previously on…" script to read at the next session, saved as a note in **Sessions**.
- Ask everyone before you publish. Music from Spotify or most commercial tracks can't go into a published podcast, so use music you have the rights to.

## Campaigns and one-shots

Use the **Playing** menu at the top of the DM screen to switch between campaigns and one-shots, or to add, rename or delete them. Each one has its own notes, handouts, scenes, run sheets, look, recordings and assistant chat. Your sound library is shared between them.

**Backups:** everything lives in your browser, so back up now and then. In **Playing → New or manage…**, **Back up** saves a whole campaign as one .zip: notes, handouts, scenes, random sounds, run sheets, Spotify pins and its look, plus (if you choose) the sounds you added on this device and the recordings. **Restore a backup…** brings it back on any computer, either as a new campaign or replacing the original. The file contains your notes, so keep it private. Your Gemini key and Spotify sign-in are never included.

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
