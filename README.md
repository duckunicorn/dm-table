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
- **Sound effects**: buttons. Keys **1–9 and 0** fire the first ten, **Space** pauses the music and **Esc** fades everything out.
- **Scenes**: save the current mix and bring it back with one click.
- **Read-aloud**: put text full-screen on every player's device.
- **Show track names**: switch it off so players don't see "Boss Battle Theme" early.
- **Players**: a green dot means that player's sound is on.
- **Hear it here**: switch it off if you're at the same table as your players.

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
