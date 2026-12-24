# Demo video

The launch trailer of ultrakanban, made from the real app on mock data. This folder, `demo.html`, `demo-app.html` and
`vite.demo.config.ts` are pages of their own: none of it is in the app's build (`src/app.css` keeps its Tailwind classes
out, too).

```sh
npm run demo        # opens the preview, /demo.html
npm run demo:build  # builds the page into dist-demo
npm run demo:render -- --cut all  # renders both videos into ~/Videos
```

[`scripts/demo-video`](../../scripts/demo-video/README.md) has the render script's options and how it works, and how to
check a scene with `npm run demo:check`.

## The two cuts

Both are made from the same scenes, at 30 fps and to music at 120 BPM. `config.ts` has their sizes and safe areas.

| cut     | size      | length           | for                      |
| ------- | --------- | ---------------- | ------------------------ |
| `long`  | 1920×1080 | 220 s, 21 scenes | YouTube                  |
| `short` | 1080×1920 | 60 s, 20 scenes  | Shorts, Reels and TikTok |

`storyboard.ts` is the only place that holds timing and copy. A row without `short` is in the long cut only. `*word*`
marks the accent words of a caption. `storyboard.test.ts` checks that every length is a whole number of bars and that the
captions can be read in their scene's time.

## Preview

| key or control | what it does                                                                           |
| -------------- | -------------------------------------------------------------------------------------- |
| space          | play and pause; at the end, play again                                                 |
| ← →            | previous and next scene                                                                |
| the scene bar  | jumps to a scene's start (there are no jumps into a scene: it starts from its frame 0) |
| Safe area      | draws the area text may stand in                                                       |
| Long / Short   | switches the cut, staying at the same scene                                            |
| Sound, `M`     | turns the [preview's sound](#the-previews-sound) on and off                            |

It also shows the scene's id and frame, and the bar and beat of the film.

| URL parameter      | what it does                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| `?cut=long\|short` | the cut (default `long`)                                                                               |
| `?scene=<id>`      | plays only that scene, in a loop                                                                       |
| `?t=<seconds>`     | starts at the scene that contains it                                                                   |
| `?music=1`         | with `?scene=`, plays the music too                                                                    |
| `?guides=1`        | draws the safe area                                                                                    |
| `?render=1`        | for the render script: no controls, no loop, scale 1, waiting at frame 0 until `window.__demo.start()` |

## The preview's sound

`audio/player.ts` makes the preview audible, so that a scene can be judged with its sound without rendering it. It
reads the same two manifests as the render (`audio/sfx.json` and `audio/music.json`, see
[`scripts/demo-video`](../../scripts/demo-video/README.md#the-sound)) and finds them and the files with
`import.meta.glob` (`audio/sources.ts`), so the page builds and plays silently when any of them is missing, with
nothing in the console. With `?render=1` the player isn't made at all.

- **The switch.** The Sound button, or `M`, is off at first: a browser only plays sound after a click or key press. Its
  state is kept in `sessionStorage` for the tab; after a reload it is on again, and the sound starts at your next
  click or key press (a click on the switch itself turns it off). "no sound files" beside it means there is nothing to play.
- **Effects.** Every cue (`onCue`) plays its sound's buffer, at the cue's gain times the file's, in the frame it is
  recorded: `?scene=_clock` ticks on every beat.
- **Music.** It follows the stage's clock: while the film plays, it plays from `start[cut]` plus the film's time (the
  frame over 30). Pausing stops it, and a jump to another scene (or a scene that was loading, then showed) puts it where
  the render would have it, within 50 ms. With `?scene=` it is off unless `?music=1`.

## Making a scene

[`scenes/README.md`](scenes/README.md) has how to build one, step by step, with `03-agents-claim` as the example.

A scene is a folder `scenes/<id>/`, with the id of its storyboard row, with `long.tsx` and `short.tsx`: each has a React
component as its default export, the scene in that cut. Scenes are found by their path, so there is no list to add them
to. Until a file exists, its row shows a `PlaceholderScene` (`data-placeholder` on its root).

A folder whose id starts with `_` is an extra scene that isn't in the film, opened with `?scene=`. It may have one of the
two files, which is then used in both cuts. It is 8 seconds long, or as long as its file says with
`export const seconds = 20`. `scenes/_clock` is an example of everything below, `scenes/_render-check` is for
testing the render script and `scenes/_check-fail` for testing `npm run demo:check`.

### The clock rule

**Motion is a pure function of the frame.** No `setTimeout`, no CSS transitions or keyframes, no `Math.random()`: the
render script draws the film frame by frame, and it has to look the same every time. `determinism.test.ts` fails on
them, naming the file and the line; the few files that may use one are in the list in that test.

Hooks, from `stage/clock.tsx`:

| hook                  | what it gives                                            |
| --------------------- | -------------------------------------------------------- |
| `useFrame()`          | the frame within the scene, from 0                       |
| `useSceneFrames()`    | the scene's length in this cut, in frames                |
| `useSceneCaptions()`  | the scene's captions in this cut, from the storyboard    |
| `useGlobalFrame()`    | the frame within the whole film                          |
| `useCut()`            | `{ id, width, height, safe }`                            |
| `useAt(frame, fn)`    | runs `fn` once, when the scene's clock reaches the frame |
| `useTimeline(steps)`  | `useAt` for a list of `{ at, run }`, made from an array  |
| `useLoading(promise)` | registers loading work                                   |

Frames can be skipped in the preview when the computer is slow, but no `useAt` is: those that are due run in frame order.
A frame at or after the scene's end is never reached.

Helpers, from `stage/motion.ts`: `interpolate`, `spring`, the easings, `seconds(n)`, `beats(n)` and `bars(n)` in frames,
`gridAt(frame)` (its bar and beat), and `readFrames(text)`, how long a text has to stay up to be read. `interpolate` stays
at the ends of its range; `clamp: false` lets it go on.

```tsx
const x = interpolate(useFrame(), [0, motion.snap.frames], [space(6), 0], motion.snap)
const scale = spring({ frame: useFrame() - beats(2), fps: FPS, ...motion.pop })
```

### Loading

A scene is mounted one second before it starts, hidden and with its clock stopped: `useFrame()` is 0 and no `useAt` runs.
Use that time to load. `useLoading(promise)` makes the preview hold at the scene's frame 0 until the promise settles.
Pass the same promise on every render (make it in `useState` or outside the component). A render isn't held: its script
waits for `window.__demo.idle()` instead.

### The app

`frame/README.md` has the app in a scene: `AppFrame`, its camera and its named moves, and how a scene clicks and types in
the app. `mock/README.md` has the data it shows.

## Design tokens

`stage/tokens.ts` has the look of everything the demo draws itself. Take every size, colour, radius, shadow and duration
from there, so that all the scenes look like one film. Sizes are stage px, durations are frames, and a token that differs
between the themes has a `dark` and a `light` value.

- `font` (weights 700 for display type and 500 for labels, nothing else), `type` (a scale of styles to spread:
  `...type[112]`), `space(n)` (n × 8), `radius`
- `color`, `accent` and `accentGradient` (the film's only colours beside the app's own), `glow`, `hairline`, `stroke`,
  `shadow`, `glass`, `sheen`
- `motion`: the frames and the easing of each kind of move. Use the one for the role, not one curve for everything:

| role              | token                                          | note                                                 |
| ----------------- | ---------------------------------------------- | ---------------------------------------------------- |
| something arrives | `snap`, `pop`                                  | `pop` is for `spring()` and overshoots by about 3 %  |
| something leaves  | `exit`                                         | half an arrival                                      |
| words, items      | `stagger`                                      | frames between one and the next                      |
| clear to solid    | `focus`                                        | the opacity and the blur of an arrival               |
| the sound         | `land`                                         | the frame of an arrival its sound plays on           |
| annotations       | `draw`, `trace`, `breathe`, `sheen`, `count`   | used by the kit                                      |
| an impact         | `shake`, `flash`                               | for the film's three or four biggest moments         |
| the camera        | `punchIn`, `pullBack`, `glide`, `push`, `blur` | linear is for `push` and progress bars only          |
| the cursor        | `hop`, `cross`, `press`, `release`, `ripple`   |                                                      |
| a result at rest  | `settle`                                       | at least this long before the next action or the cut |

Position and scale may overshoot; opacity, colour, numbers and the cursor never do.

## The kit

`kit/` has what is drawn over the app: the scene's background, captions, callouts, the cursor, stamps and more. Its
`README.md` has the rules of the film's look and each component's props. `?scene=_kit` shows them all.

## The beat grid

A beat is 15 frames and a bar is four beats, 60 frames or 2 seconds. Every scene starts on a bar line, so `beats(n)` and
`bars(n)` within a scene are on the music's grid.

## Sound cues

`useSound(frame, id, { gain })` from `audio/cues.ts` records a sound at a frame of the scene; inside a `useAt` callback
(before any `await`) it is `playSound(id, { gain })`. `gain` is from 0 to 1 (default 1). A cue is `{ frame, id, gain }`
with the frame of the whole film. `onCue(listener)` gets every cue as it happens and returns the function that ends it.
The log is emptied when the film starts over or jumps. The ids are in `audio/ids.ts`:

| id            | what it is                       | used for                                     |
| ------------- | -------------------------------- | -------------------------------------------- |
| `whoosh`      | a short air sweep                | a camera punch-in or pull-back               |
| `slide-stone` | stone dragged on stone, short    | a caption or a panel sliding in              |
| `slide-metal` | metal sliding and locking, short | a card changing column, a window slamming in |
| `click`       | a crisp mouse click              | the cursor clicking                          |
| `tick`        | a very short, soft tick          | a checkbox, a counter step                   |
| `pop`         | a soft pop                       | a callout, a chip, a card appearing          |
| `slam`        | a heavy stamp impact             | `Stamp`, `TitleCard`                         |
| `hit`         | a deep impact with a tail        | a smash cut, the logo                        |
| `rise`        | a riser of about 1.5 s           | the second and a half before a reveal        |
| `success`     | a short bright chime             | merged, approved, checks green               |
| `error`       | a short low buzz                 | a failing check, a failed run                |
| `notify`      | a phone notification             | `PhoneNotification`                          |
| `type`        | one key of a keyboard            | typing, every few characters                 |
| `switch`      | a light switch                   | the theme changing                           |

`audio/sfx.json` has each id's file and the gain it is mixed at. The files are in `audio/sfx/` (CC0, `CREDITS.md` there
says who made each), with the second candidates of some in `alternates/`. `scripts/demo-video/make-sfx.sh` cuts them from
the originals, and `?scene=_sounds` shows them one bar each.

## `window.__demo`

What a script uses to drive the page. It describes the film that is open: with `?scene=`, that one scene.

| member                          | what it is                                                                  |
| ------------------------------- | --------------------------------------------------------------------------- |
| `cut`, `width`, `height`, `fps` | the cut and its size                                                        |
| `totalFrames`                   | the film's length                                                           |
| `scenes`                        | `{ id, title, startFrame, frames }` of each scene                           |
| `ready`                         | a promise: the fonts have loaded and the first scene's loading work is done |
| `idle()`                        | a promise: no scene, the hidden next one included, has loading work pending |
| `start()`                       | starts playing                                                              |
| `skipGap()`                     | the film stands still for the time since its last frame                     |
| `cues()`                        | the sound cues so far                                                       |
