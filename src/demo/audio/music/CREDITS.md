# Music

## The committed file

`track.m4a` is **“Inspired” by Kevin MacLeod** (<https://incompetech.com>), licensed under
[Creative Commons Attribution 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Source:
<https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600022>.

Changes: trimmed to its first downbeat and to 3:42, with 20 ms fades at both ends, re-encoded as 48 kHz stereo AAC. It
is not stretched: it is at 120 BPM already.

**This file is under CC BY 4.0, not under the repository's MIT licence.** The video credits it on its end card and in
its description as “Music: Inspired by Kevin MacLeod (CC BY 4.0)”, the `credit` of `../music.json`.

`npm run demo:music` makes it again from the original (`scripts/demo-video/fetch-music.mjs`), and
`npm run demo:music -- --candidate 2` puts the second candidate in its place (then commit `track.m4a` and
`music.json`).

## The candidates

All three are by Kevin MacLeod on incompetech.com, which licenses every piece under CC BY 4.0 for free, with no account
(the “Standard License” there is the paid option for those who do not want to credit him). Tempo and form were measured
with `scripts/demo-video/beat-grid.mjs` (onsets from the spectral flux) and `ffmpeg -af ebur128`.

| rank | title                      | page (ISRC)               | tempo: page / measured | length (at 120 BPM) | SHA-256 of the original                                            |
| ---- | -------------------------- | ------------------------- | ---------------------- | ------------------- | ------------------------------------------------------------------ |
| 1    | [Inspired][inspired-mp3]   | [USUAN1600022][inspired]  | 120 / 120.000          | 4:46 (4:46)         | `40b1af74145cedac77814d060155ad4658e04efa14d1b649decedc98fbb25f69` |
| 2    | [Motivator][motivator-mp3] | [USUAN1100803][motivator] | 126 / 126.000          | 3:58 (4:10)         | `f34e279c759a7bb0fdeb6cea0b5a4e6264d7677408fbb48ecf13f5c538d13478` |
| 3    | [Realizer][realizer-mp3]   | [USUAN1900024][realizer]  | 125 / 125.000          | 5:10 (5:23)         | `6ec41cbd5fef962ec258492693c6cc050c6b27403dbbca1f42dd48af8eba409e` |

Licence of each: CC BY 4.0, <https://creativecommons.org/licenses/by/4.0/>. Each is instrumental, in 4/4, and steady:
sequenced at an exact tempo, its onsets at bars 1, 32 and 100 of the prepared track are within 8 ms of the 120 BPM grid
(Inspired −1.3, 0.1, 0.2 ms; Motivator 7.2, 1.5, −0.9 ms; Realizer 6.8, −3.4, −3.8 ms).

### 1. Inspired (committed)

- **The source's words**: feel “Bright, Relaxed, Calming, Uplifting”; instruments “Guitar, Synths, Percussion”; genre
  Electronica; “Quite a broad piece. Could be used for corporate films of intricate industrial processes, or a flashback
  scene to the time at the lake a few summers ago. … It is really quite versatile!”
- **Made by a person**: composed and produced by Kevin MacLeod, a composer publishing on incompetech.com since the early
  2000s; uploaded 2016-04-20, years before AI music generators. Its description says nothing of AI performers (the
  catalogue says so where one was used, as on “On Hold for You” and “Paradise Found”).
- **Why first**: its words are the closest to a keynote product film: bright and uplifting, guitar over synths, “corporate
  films”, and no rock, dance or novelty in the description. It needs no stretching at all (no artefacts), and is long
  enough to cover the long cut without a loop.
- **Form**: level from the start (−13 LUFS momentary in each bar, ±1 dB), so there is no quieter opening to put under
  the smash cut, and no drop of more than 6 dB until the end: the long cut starts at 0 s, the short cut at 160 s (bars
  81–110). Its loudness hardly changes, so the short cut's minute is chosen by how bright it is (the 2.5–6 kHz band,
  measured per bar): 160–220 s is the brightest minute, the main theme after the quiet breakdown at 112–142 s, and
  160 s starts one of its 4-bar phrases. The minute from 60 s, picked first by loudness, holds the darker middle
  section and the start of the breakdown.

### 2. Motivator

- **The source's words**: feel “Bouncy, Bright, Driving, Uplifting”; instruments “Bass, Drum Kit, Synths”; genre Rock;
  “Classic style corporate-presentation rock piece.”
- **Made by a person**: Kevin MacLeod, uploaded 2011-03-07.
- **Why second**: “corporate-presentation” and “uplifting” fit, but it is filed as rock, louder (−9 LUFS) and busier
  than a keynote film wants, and at 126 BPM it is stretched by 4.8 %, near the 5 % where stretching is heard.
- **Form**: level from the start, no 6 dB drop; the short cut would start at 162 s.

### 3. Realizer

- **The source's words**: feel “Grooving, Bright, Driving”; instruments “Synths, Drums”; genre Disco; “We would like to
  interrupt this announcement for a dance break!”
- **Made by a person**: Kevin MacLeod, uploaded 2019-07-18.
- **Why third**: bright and driving clean synths, but its own words make it dance music, further from the keynote mood
  than the other two; stretched by 4 %.
- **Form**: level from the start, no 6 dB drop; the short cut would start at 126 s.

### Left out

Pookatori and Friends (124 BPM, novelty “kawaii” description), Overcast (120 BPM, “dreamy, watery disco … might clear
the dance floor at 3am”), Delightful D and Voxel Revolution (under 3:44 at 120 BPM), and On Hold for You (an
AI-performed saxophone, by its own description). No candidate on incompetech had the sparse opening that lifts into the
groove; none of the three has a breakdown either.

[inspired]: https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600022
[inspired-mp3]: https://incompetech.com/music/royalty-free/mp3-royaltyfree/Inspired.mp3
[motivator]: https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100803
[motivator-mp3]: https://incompetech.com/music/royalty-free/mp3-royaltyfree/Motivator.mp3
[realizer]: https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900024
[realizer-mp3]: https://incompetech.com/music/royalty-free/mp3-royaltyfree/Realizer.mp3
