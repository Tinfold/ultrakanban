# Rendering the demo video

`render.mjs` turns the demo page ([`src/demo`](../../src/demo/README.md)) into an MP4, one frame at a time, and then
mixes its sound ([below](#the-sound)). How long
a frame takes to draw doesn't matter, so the video is smooth on any computer and the same on every run.

```sh
npm run demo:render -- --cut all            # both videos
npm run demo:render -- --scene 01-hook      # one scene, to see how it came out
```

Both cuts take about 7 minutes on an ordinary computer, about 20 frames a second. It needs Node 22, `ffmpeg` with libx264 on `PATH`, and Chromium: `$CHROMIUM`, or the first of `chromium`,
`chromium-browser` and `google-chrome` on `PATH`. Nothing is downloaded.

## Options

| option                   | what it does                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| `--cut long\|short\|all` | the cut (default `long`); `all` renders the long one and then the short one                           |
| `--scene <id>`           | only that scene; also one that isn't in the film, such as `_clock`                                    |
| `--from <s>`, `--to <s>` | only this part, in seconds of the film, or of the scene with `--scene`                                |
| `--fps <n>`              | frames per second of the video (default 30, which the film is made in)                                |
| `--scale <n>`            | draws this many times larger and scales down (default 1); 2 gives sharper text                        |
| `--out <file.mp4>`       | where the video goes; not with `--cut all`                                                            |
| `--no-build`             | uses `dist-demo` as it is, instead of building the page first                                         |
| `--frames-dir <dir>`     | keeps the pictures, as `00000.png` and so on; `--cut all` makes a folder for each cut in it           |
| `--poster <s>`           | also writes a picture of this moment, counted as `--from` is; with `--scale 2` it has the double size |
| `--chapters`             | also writes the scenes and their start times, as YouTube reads them in a video's description          |
| `--no-audio`             | leaves the video silent                                                                               |
| `--no-music`             | the sound effects only                                                                                |
| `--music`                | the music also under a part (`--scene`, `--from`, `--to`), which has none otherwise                   |
| `--require-music`        | stops when `music.json` or its file is missing, instead of warning; implies `--music`                 |
| `--audio-only`           | no render: mixes the sound again for the video that is there, from its `.cues.json`                   |
| `--audio-dir <dir>`      | reads `sfx.json` and `music.json` from there instead of `src/demo/audio`                              |
| `--probe <file.json>`    | also measures the page as it renders, for `check.mjs` (below); not with `--cut all`                   |

YouTube only shows chapters when there are at least three, each of 10 seconds or more, so a shorter scene is part of the
chapter before it.

## Where the files go

| what is rendered      | where                                                         |
| --------------------- | ------------------------------------------------------------- |
| a whole cut           | `~/Videos/ultrakanban-demo-<cut>.mp4`                         |
| `--scene`             | `out/<cut>-<scene id>.mp4` in the repository (ignored by git) |
| `--from`, `--to`      | `out/<cut>-<from>-<to>.mp4`                                   |
| `--scene` with a part | `out/<cut>-<scene id>-<from>-<to>.mp4`                        |

Beside the video, with the same name:

- `.cues.json`: the sound cues, `{ fps, frames, cut, start, cues: [{ frame, id, gain }] }`, with the frames counted from
  the video's first one; `start` is where the video begins in the cut, in seconds
- `.png` with `--poster`, `.txt` with `--chapters`

The video is called `.mp4.part` until it is complete, so a render that fails leaves the last good one alone.

## The sound

`audio.mjs` mixes it after the frames are encoded, from two manifests in `src/demo/audio` (or `--audio-dir`). Both
may be missing: the render then says what is, and goes on with what there is.

- **`sfx.json`**: `{ "<SoundId>": { "file": "sfx/<id>.ogg", "gain": 0.8 } }`, the files relative to it. The ids are
  `SOUND_IDS` in `src/demo/audio/ids.ts`. A cue whose sound has no file is left out, with one warning per id.
- **`music.json`**: `{ "file": "music/track.m4a", "bpm": 120, "start": { "long": 0, "short": 32 }, "gain": 0.5, … }`
  and the track's title, artist and license. The file is at 120 BPM with its first downbeat at 0; `start` is where
  each cut begins in it, in seconds (a whole number of bars).

**The music** is committed (`src/demo/audio/music/track.m4a`, CC BY 4.0: `CREDITS.md` there has the track, why it was
chosen and two others). `npm run demo:music` makes it and `music.json` again from the original: `fetch-music.mjs`
downloads it from its pinned address, checks its SHA-256, cuts it to its first downbeat, stretches it to 120 BPM
(`rubberband`, else `atempo`), trims it and checks that its onsets at bars 1, 32 and 100 are within 30 ms of the grid
(`beat-grid.mjs`, which also measures a file's tempo). `-- --candidate 2` prepares another candidate, `--preview
<file.mp4>` its loudest 30 seconds with a click on every beat for the first 10.

The mix:

1. **Effects.** Each sound is decoded once by ffmpeg to 48 kHz stereo float samples and added, in Node, into one buffer
   as long as the video, at each cue's time (`frame / fps`) and gain (the cue's times the file's).
2. **Music.** From `start[cut]` plus where the video begins in the cut, at its gain, as long as the video, with a 50 ms
   fade in and a 1.5 s fade out. A part of a cut has it only with `--music`.
3. **Master.** The two together, then `loudnorm` to −14 LUFS integrated in two passes: the first measures, the second
   applies the measured values (`linear=true`), so every run gives the same sound. Its true peak is aimed at −2 dBTP,
   so that it is at most −1.5 dBTP after the AAC encoder. When reaching −14 LUFS would take the peak over that (a short
   part with a few loud effects and no music), the gain stops at the peak instead, and the part comes out quieter. AAC at 192 kb/s, 48 kHz stereo, muxed in with the video
   stream copied as it is.

**Testing it** without the real sounds: `test-sounds.mjs` writes stand-ins, a short sine beep of its own pitch for each
id and a click track at 120 BPM (louder on each bar's first beat) as the music.

```sh
node scripts/demo-video/test-sounds.mjs out/sounds
npm run demo:render -- --scene _clock --music --audio-dir out/sounds
ffmpeg -i out/long-_clock.mp4 -af ebur128=peak=true -f null -    # −14 LUFS, a peak of −1.5 dB or under
```

`_clock` has a `tick` on every beat, which comes out on the music's clicks.

## Checking a render

Nobody watches the video before it is finished: whoever makes a scene checks it. `check.mjs` renders, measures what can
be measured and lays out the rest as pictures to look at.

```sh
npm run demo:check -- --scene 03-agents-claim            # one scene, in the long cut
npm run demo:check -- --cut all --scene 03-agents-claim  # in both cuts
npm run demo:check -- --cut all --twice                  # both whole cuts, each rendered twice
```

| option                   | what it does                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `--cut long\|short\|all` | the cut (default `long`); a scene that isn't in a cut is skipped for it, with a line saying so    |
| `--scene <id>`           | only that scene; also one that isn't in the film, such as `_kit`                                  |
| `--twice`                | renders a second time and compares (rule 9)                                                       |
| `--strip [<s>]`          | writes a motion strip of the moment `<s>`, counted as `--from` is; without it, of each first move |
| `--no-build`             | uses `dist-demo` as it is                                                                         |

It renders through `render.mjs` into `out/<cut>-<name>.mp4` (`<name>` is the scene's id, or `film`), keeps the frames
in `out/<cut>-<name>.frames/` and probes the page while it renders (`--probe`): on every 15th frame and on each scene's
last frame, it notes in stage px the rectangle, opacity and smallest type of every element with `data-kit`, the
`data-camera-scale` of every app frame on screen and whether a `data-placeholder` shows; on every frame, the captions
and callouts on screen with their text, and the camera scales. Then it prints a line per rule, with the scene and the
time of each finding, writes the same to `out/<cut>-<name>.check.json`, and exits with 1 when a rule fails (2 when it
couldn't check).

| rule              | what fails                                                                                                                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Format         | not the cut's size, 30 fps, H.264, yuv420p and exactly the storyboard's seconds; once `src/demo/audio/sfx.json` or `music.json` exists, no AAC audio at 48 kHz in stereo                                              |
| 2. No placeholder | a `PlaceholderScene` on any probed frame                                                                                                                                                                              |
| 3. Safe area      | a `caption`, `title-card`, `callout`, `chips`, `stamp`, `logo` or `phone-notification` outside the cut's safe area while its opacity is above 0.5                                                                     |
| 4. Type sizes     | captions under 40 px in the long cut and 48 px in the short one, callouts and chips under 22 px and 26 px, transforms included                                                                                        |
| 5. Never parked   | more than 45 identical frames in a row in the long cut, 20 in the short one; except at the end of `21-outro`                                                                                                          |
| 6. Clean cuts     | a kit element half-way in or out (an opacity between 0.05 and 0.95) on a scene's last frame                                                                                                                           |
| 7. Sound          | more than three cues in 30 frames, or two on one frame; with sound, a true peak above −1.5 dB, and for a whole cut a loudness other than −14 LUFS (±0.5). The loudness of a scene is only reported                    |
| 8. Camera         | a warning: in the long cut, an app frame on screen for more than 5 seconds without a zoom of 15 % (from its first frame, a zoom's start or to its last frame); in the short cut, a scene whose app frame doesn't zoom |
| 9. Same twice     | with `--twice`: a second render with other frames or other decoded audio                                                                                                                                              |
| 10. Time to read  | a warning: a caption or callout up (above an opacity of 0.5) for less than its `readFrames`, half a second and 0.3 s a word                                                                                           |

A zoom is a move of the camera, faster than its slow push, that changes its scale by 15 % or more. The camera line lists
them, so that it also shows what the film does.

**Contact sheets.** From the kept frames, one a second of a scene (of a whole cut, one every 2 seconds of the long one
and every second of the short one), each with its scene and time on it:

- `out/<cut>-<name>.sheet-<n>.png`, 20 frames a sheet, 640 px wide in the long cut and 360 px in the short one: the
  width a phone shows the video at. What can't be read here can't be read in the video.
- `out/<cut>-<name>.overview.png`: all of them small on one sheet, for the rhythm of the whole.

**Motion strips.** A frame a second can't show a move. `out/<cut>-<name>.strip-<s>.png` has the twelve frames from that
moment on, numbered, reading left to right: the blur of the fast frames, the overshoot, the frame it lands on, anything
caught half-way.

**How to use it.** Run it on your scene in both cuts and fix what fails. Then read every contact sheet as an image and
fix what is crowded, cut off, too small, soft or dull, look at the overview for the rhythm, and read a strip of every
move that matters (`--strip` gives the first of each scene, `--strip <s>` any other). `scenes/_check-fail` has one of
each fault, so the check itself can be checked: it has to fail on rules 3 to 7 and warn on rule 10.

## How it works

`render.mjs` reads the options and has the main loop, `film.mjs` drives the page, `in-page.mjs` is what runs inside it,
`serve.mjs` serves `dist-demo`, `encode.mjs` runs ffmpeg and `audio.mjs` mixes the sound. `check.mjs` runs `render.mjs` and checks what it made. For each frame of the video the script:

1. moves the page's clock on, which runs the timers that are due;
2. runs the animation frames, once;
3. waits until the page stands still;
4. puts the CSS animations at the video's time;
5. waits for `window.__demo.idle()`, takes the picture and hands it to ffmpeg.

It takes plain screenshots (`Page.captureScreenshot`) of the system's Chromium. The stricter way, the
`HeadlessExperimental.beginFrame` command of `chrome-headless-shell`, wasn't needed: the frames already come out the same.

**The clock.** Playwright's fake clock replaces `Date`, the timers and `performance.now()` in the page and its iframes. It
stands at Tuesday, 12 January 2027, 10:42 UTC when the page loads and only moves by the script. Every render starts at
that time, also one with `--from`. Two things are done differently from `page.clock`'s own way:

- It runs animation frames every 16 ms, which doesn't fit a frame of the video, so the film would skip one now and then.
  `in-page.mjs` has a `requestAnimationFrame` that runs once per frame.
- It rounds every step up to a whole millisecond, which adds up to a second per minute. The script gives it whole steps
  to the video's own time.

**Standing still.** Answers of the mock API, React's commits, observers and fonts run on real time. The page is ready when
nothing in it has changed for three drawn frames, no request is open and no loading work is pending. While a scene loads
(`useLoading`, such as an `AppFrame` starting the app), the clock moves on 10 ms at a time and the film stands still
(`window.__demo.skipGap()`), so the clock runs a little ahead of the video after that. It always runs ahead by the same
amount, because each of those steps waits until the page stands still.

**CSS animations and transitions** run on real time too. Each one in `document.getAnimations()` is paused and set to the
time since the frame it was first seen in. One that has reached its end is finished, so that the app gets its
`transitionend` or `animationend`: a closing dialog waits for that.

**What is switched off**, because it can't be set to a moment:

- smooth scrolling (`behavior: 'smooth'`) jumps to its end
- the text cursor doesn't blink

Videos and animated pictures (GIF, animated WebP or SVG) play on real time: don't use them in a scene.

**The render fails**, with the reason, when the page has an error, calls `console.error` or asks for anything that isn't
its own. The browser, ffmpeg and the server are stopped however it ends, also on Ctrl+C.

## When two renders differ

The scene `_render-check` shows everything that has to follow the video's time: the film's frame, a CSS animation, a
transition, an interval, an iframe's animation frames, and the date. Render it twice and compare:

```sh
npm run demo:render -- --scene _render-check --frames-dir out/a
npm run demo:render -- --scene _render-check --frames-dir out/b --no-build
diff -rq out/a out/b && echo same
```

- **It differs too:** the cause is the browser or this script. Look at which row of the first different frame it is.
  A new Chromium or other fonts change the pictures, so only compare renders of the same computer.
- **Only your scene differs:** compare its frames the same way, then look for what the clock doesn't reach in the place
  where they differ: `Math.random()`, a worker, a video or animated picture, or work that ends at a time of its own and
  isn't registered with `useLoading`.
