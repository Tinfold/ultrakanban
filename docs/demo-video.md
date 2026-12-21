# The demo video

A launch trailer for ultrakanban, made from the real app on mock data, in two cuts from the same scenes:

| cut     | size      | length     | for                      |
| ------- | --------- | ---------- | ------------------------ |
| `long`  | 1920×1080 | about 3:40 | YouTube                  |
| `short` | 1080×1920 | 60 seconds | Shorts, Reels and TikTok |

Both run at 30 fps, are cut to music at 120 BPM (a bar is 2 seconds) and have sound effects. Everything lives in
`src/demo/` (with `demo.html`, `demo-app.html`, `vite.demo.config.ts`) and `scripts/demo-video/`, and none of it is in
the app's production bundle. This page is the overview; the READMEs next to the code are for whoever writes scenes:
[`src/demo`](../src/demo/README.md), [`frame`](../src/demo/frame/README.md), [`kit`](../src/demo/kit/README.md),
[`mock`](../src/demo/mock/README.md), [`story`](../src/demo/story/README.md),
[`scenes`](../src/demo/scenes/README.md) and [`scripts/demo-video`](../scripts/demo-video/README.md).

## How it is made

- **The real app in an iframe.** Each scene shows the app's own components, so a new render shows the new UI.
- **A fake backend in the browser.** `src/demo/mock` replaces `fetch('/api/…')` and the live-updates `EventSource`
  with a world kept in memory. The data is a story, the Lumen board (`src/demo/story`).
- **A stage and a camera.** The stage scales and pans the app like a camera (`src/demo/stage`, `frame`) and draws
  captions, callouts, the cursor and more on top (`kit`).
- **Motion is a pure function of the frame.** No timers, CSS transitions or `Math.random()`: the render script draws the
  film frame by frame, so it is smooth on any computer and the same every time.
- **Sound from cues.** Scenes record cues (`useSound`); the render mixes the sound files and the music at the cues'
  times.
- **The storyboard.** `src/demo/storyboard.ts` is the only place with the scenes' order, lengths and captions.

## What it needs

Node 22 or newer, and for rendering `ffmpeg` (with libx264) and Chromium (`$CHROMIUM`, or `chromium`,
`chromium-browser` or `google-chrome` on `PATH`). Run `npm install` first. Nothing is downloaded when rendering.

## Preview

```sh
npm run demo         # opens /demo.html
npm run demo:build   # builds the page into dist-demo
```

Space plays and pauses, ← → change scene, the **Long / Short** switch changes the cut, **Safe area** draws where text
may stand, and the **Sound** switch (or `M`) turns the sound of effects and music on (browsers allow sound only after a
click or key press).

| URL parameter      | what it does                                |
| ------------------ | ------------------------------------------- |
| `?cut=long\|short` | the cut (default `long`)                    |
| `?scene=<id>`      | plays only that scene, in a loop            |
| `?t=<seconds>`     | starts at the scene that contains it        |
| `?music=1`         | with `?scene=`, plays the music too         |
| `?guides=1`        | draws the safe area                         |
| `?render=1`        | for the render script: no controls, scale 1 |

## Render

```sh
npm run demo:render -- --cut all     # both cuts, about 7 minutes
npm run demo:render -- --cut long    # or short
npm run demo:render -- --scene 01-hook   # one scene, to see how it came out
```

Whole cuts go to `~/Videos/ultrakanban-demo-<cut>.mp4`; a scene or part goes to `out/` in the repository (ignored by
git). Other options: `--from`/`--to` (seconds), `--scale 2` (sharper), `--out`, `--no-build`, `--frames-dir`,
`--poster <s>`, `--chapters` (a scene list for YouTube's description), `--no-audio`, `--no-music`, `--music`,
`--require-music`, `--audio-only`. The full table is in the [render README](../scripts/demo-video/README.md#options).

## Check a render

```sh
npm run demo:check -- --scene 03-agents-claim            # one scene, long cut
npm run demo:check -- --cut all --twice                  # both whole cuts, each rendered twice
```

It renders, then measures and exits with 1 when a rule fails: the format (size, 30 fps, H.264, audio), no placeholder
scene, text inside the safe area, type sizes readable on a phone, the picture never parked, clean cuts, the sound (no
crowded cues, true peak, −14 LUFS for a whole cut), the camera's zooms (a warning), that two renders are identical
(`--twice`) and that text stays up long enough to read (a warning). It also writes contact sheets
(`out/<cut>-<name>.sheet-<n>.png`, `.overview.png`) at the size a phone shows the video, and motion strips
(`--strip [<s>]`). Read the sheets as images: what can't be read there can't be read in the video. The rules are in the
[render README](../scripts/demo-video/README.md#checking-a-render).

## Changing it

- **A caption or a scene's length:** the row in `src/demo/storyboard.ts`. Lengths are whole bars (2 seconds);
  `*word*` marks accent words. `npm test` (`storyboard.test.ts`) checks the bars and that captions can be read in time.
- **The address on the end card:** `SITE` in `src/demo/config.ts`.
- **Adding a scene:** add a row to the storyboard and a folder `src/demo/scenes/<id>/` with `long.tsx` and `short.tsx`
  (found by path, no list to update). [`scenes/README.md`](../src/demo/scenes/README.md) builds one step by step. Until a
  file exists the row shows a placeholder.
- **A sound or the music:** the manifests `src/demo/audio/sfx.json` and `music.json` and the files beside them. Sources
  have to be free, under open licences and made by people (not AI-generated), and the music is always credited. Put
  where each came from in `CREDITS.md` next to it.
- **The mock data:** the story in `src/demo/story` (what boards, tickets and plans the app shows) and the builders in
  `src/demo/mock`. `npm test` runs `mock/contract.test.ts`, which fails when the mock stops answering like the real
  server; its README says how to fix that.

## Music

The track, “Inspired” by Kevin MacLeod, is committed in `src/demo/audio/music/` and is licensed CC BY 4.0, **not**
under the repository's licence. `npm run demo:music` makes it and `music.json` again from the original (it downloads
from a pinned address, checks the SHA-256, cuts it to the first downbeat and checks the beat grid);
`npm run demo:music -- --candidate 2` swaps in the second candidate. Then commit `track.m4a` and `music.json`. The track
must be at 120 BPM so scenes land on the beat.

## Credits

The music's credit is the `credit` field of `src/demo/audio/music.json`, “Music: Inspired by Kevin MacLeod (CC BY 4.0)”:
it is on the end card, and **put it in the video's description** too. The sound effects are CC0, so need no credit, but
`src/demo/audio/sfx/CREDITS.md` names the author of each, and `music/CREDITS.md` has the track and its licence.

## When to render again

When the UI changes: the video is built from the real components, so a new render shows the new UI. Also after a change
to the storyboard, the story, a scene or the sounds. Check with `npm run demo:check -- --cut all --twice`, then render
`--cut all` and upload.
