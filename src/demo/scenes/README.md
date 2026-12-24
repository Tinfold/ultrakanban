# Building a scene

How a scene of the film is made, step by step, with `03-agents-claim` (an agent takes a ticket, its run shows on the
card, the checklist ticks, two more agents take theirs) as the example. Read [`../README.md`](../README.md) (the clock
rule, the tokens, the cues), [`../frame/README.md`](../frame/README.md) (the app, its camera and its actions) and
[`../kit/README.md`](../kit/README.md) (what is drawn over it) first; this file is about putting them together.

## 1. The files

A scene is a folder with the id of its storyboard row. `03-agents-claim/` has:

| file           | what it has                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `long.tsx`     | the long cut, 1920×1080: the default export is the scene                                            |
| `short.tsx`    | the short cut, 1080×1920                                                                            |
| `shared.ts`    | what both cuts use: the opening world, the world's changes, the targets, the camera's room, the run |
| `StepRing.tsx` | a component both cuts draw                                                                          |

Only `long.tsx` and `short.tsx` are found by their names; any other file in the folder is yours. Put in `shared.ts`
everything that is about the story (what changes, in what order, with what data), and leave in each cut what is about
the picture (when, where the camera is, what is drawn over it). The short cut is **not** the long one squeezed: it is
one moment of it, framed for a phone, in a few seconds.

The length and the captions come from `../storyboard.ts`: `useSceneFrames()` and `<Caption index={n} />`. Don't write
copy into a scene that belongs in the storyboard. Callouts are the scene's own.

## 2. The world and its updates

The scene opens on a moment of the story (`storyWorld('planned')`, see [`../story/README.md`](../story/README.md)) and
changes it with `app.update(fn)` from a `useAt` or a `useTimeline`: the change reaches the app as a live update and
the app refetches, as it does from the server. **Never draw a part of the app yourself**: a badge, a count or a
moving card is the real app showing a changed world.

- A change is a pure function from one world to the next (`claim`, `start`, `estimate`, `heartbeat`, `tick` in
  `shared.ts`). Change one ticket and pass the board through `boardDetail({ ...detail, tickets })`, which works its
  counts and positions out again (`changeTicket`).
- When the moment isn't quite what the scene needs, change the opening world in the same way and say why
  (`openingWorld`: #62's run has ended, so the board has a free agent for each of the three claims).
- Take the data from the story, so the scene agrees with the others: ticket ids and numbers from `../story/ids.ts`,
  agents from `WORKERS`, files from the ticket's `files`, and run steps in the agent loop's own format,
  `Read: src/app/service-worker.ts`.
- A run's `seenAt` has to be fresh in every update (`ago({})`), or `RunStatus` shows it as stalled after three minutes
  of the story's clock. Keep `startedAt` from the update before, or the elapsed time starts again.
- An update is drawn on the frame **after** its action (`APP_LAG`, 1 frame). Make it `APP_LAG` early and play its
  sound on the beat:

```tsx
useTimeline([
  { at: MOVE - APP_LAG, run: () => app.update(start(FIRST.id)) },
  { at: MOVE, run: () => playSound('slide-metal') },
  ...STEPS.map((at, i) => ({ at: at - APP_LAG, run: () => app.update(tick(FIRST.id, i + 1)) })),
])
```

`useTimeline(steps)` is `useAt` for a list, for actions made from an array: hooks can't be called in a loop.

## 3. The camera: a zoom on every beat, the push between

Every beat of the scene (each line of its ticket) has a camera move from `useCamera` that **lands on a beat** (a
multiple of 15 frames): start it `motion.<move>.frames` before. Between moves the camera keeps zooming slowly (the
`push`, 3 % over the hold), so the picture is never parked.

```tsx
const camera = useCamera('app', [
  { at: 0, to: 'wide' },
  { at: beats(6) - motion.punchIn.frames, to: targets.card, area: above, maxScale: 2.4 }, // lands at 3 s
  { at: beats(14) - motion.punchIn.frames, to: lowerPart(card), area: above }, // closer, lands at 7 s
  { at: beats(22), to: [todoColumn, inProgressColumn], frames: beats(1) }, // pull-back, lands at 11.5 s
])
```

- **Which move.** Closer is a `punchIn`, wider a `pullBack`, the same scale a `glide`. The check counts a zoom of
  15 % or more: in the long cut one at least every 5 seconds, in the short cut at least one. Two punch-ins in a row
  need room between them: cap the first with `maxScale` (2.4 here, so the second can go to 3).
- **What it frames.** A target, a list of targets (the rectangle around them: `[targets.card, targets.inProgressHeader]`
  frames a card and the column it is going to), or a rectangle of the frame (`lowerPart(card)`). A target is measured
  once, on the frame its move starts, so measure for what the frame will show: the card's run line comes in as the
  close-up lands, so the shot aims at the card's lower part.
- **Where it puts it.** `area` is where on the stage the target goes; the safe area by default. With captions at the
  bottom, keep what a beat is about above them and their scrim (`above`, `CAMERA_ROOM`).
- **Tilt** is for the wide establishing shot only. `rect()` doesn't know about it, so bring it to 0 before anything
  points at the app (a callout, a ring, the cursor): here it goes while the avatar pops on and is flat when the card
  moves and its callout comes.
- **Captions over the app.** The zoomed app fills the stage, so a caption would stand on cards. `<SceneShell
scrim="bottom">` fades the app into the background behind the caption band; `scrimUntil` takes it away for a part
  without captions (here the pull-back, which then gets the whole safe area).
- **Legibility.** App text is small: 11 px for a card's meta line and its run, 13 px for its title. Text a beat is
  about has to be 24 px or more on the long cut's stage and 26 px on the short cut's, so a card's run needs a camera
  scale of 2.2 or more (2.4 and 3 here). A wide shot is for the shape of the board; let a callout carry its words.

## 4. What is drawn over it

- **Anchor to `rect()`.** `app.rect(target)` is where an element is on the stage on this frame, camera included, so a
  callout or a ring follows it through a move. Read it while rendering, in the component that draws the annotation
  (`StepRing` reads its own), and draw nothing while it is `null`.
- **Pin a callout's `side`** when the camera moves under it: left to itself it takes the first side with room, and
  that changes as the target grows. Pick a side that has room at every scale of the move: "claimed by …" sits above
  the card both wide (where the right side is the next column, and the label would be pushed back over the card) and
  close.
- **A stable rectangle.** Anchor to something that doesn't move while the beat goes on: "many agents, one board"
  points at the top of In Progress, not at the cards that arrive there one by one.
- **At most two things ask for attention at once**: a caption and a callout, or a caption and a ring.

## 5. The order and the time of an action

1. The cursor arrives (`hop` or `cross`), at a stop's `at`, on a beat.
2. It presses: the click is the stop's `click`, its sound the kit's `click`.
3. The app answers within three frames (`APP_LAG` for an update; a dialog's own opening takes its own time).
4. The result rests for `motion.settle` (12 frames) before anything else happens, the next action or the cut.

Text stays up for its reading time, `readFrames(text)` (15 frames and 9 a word): from when it has landed to when its
exit starts. A callout lands `motion.draw.frames + motion.land` after its `from` and leaves over `motion.exit.frames`
before its `until`, so give it `readFrames + 13` frames. `claimed by claude/sonnet/medium` (3 words, 42 frames) runs
from 60 to 114. Without `until`, an annotation stays to the cut, which is a clean last frame.

## 6. Sounds

The kit makes its own: `Caption` a `slide-stone`, `Callout` a `pop` when its label lands, `TitleCard` and `Stamp` a
`slam`, `Counter` a `tick`, the cursor a `click`. `Ring`, `Sheen` and `Spotlight` are silent. The scene adds the
sounds of what the app does and of the camera, with `playSound` in its timeline:

| when                             | sound         |
| -------------------------------- | ------------- |
| an avatar or a badge appears     | `pop`         |
| a card changes column            | `slide-metal` |
| a punch-in or a pull-back        | `whoosh`      |
| a checklist step, a counter step | `tick`        |

No more than three cues in any 30 frames, never two on one frame. Count them before you render: list every cue's frame
in a comment or in your head, kit ones included (a callout's at `from + 9`, a caption's at `from + 3`), and silence a
kit component with `sound={false}` where it would be the fourth. In the preview, `window.__demo.cues()` lists those of
the scene so far, and `?scene=<id>` with the Sound switch on lets you hear them.

## 7. Checking it

1. **The preview.** `npm run demo`, then `/demo.html?cut=long&scene=03-agents-claim&guides=1` and `?cut=short&…`. The
   console must stay empty: no errors and no `Mock API: no answer for …` or `no handler for …` warnings. `guides=1`
   draws the safe area: captions and callouts stay inside it.
2. **The check.** `npm run demo:check -- --cut all --scene 03-agents-claim --twice` renders both cuts twice and checks
   the format, the safe area, type sizes, that the picture is never parked, clean last frames, the sound, the camera's
   zooms, the reading time and that both renders are the same. Fix what fails, and the camera warning too.
3. **The contact sheets.** `out/<cut>-03-agents-claim.sheet-1.png` has a frame a second at the width a phone shows the
   video: read them as images. What you can't read there can't be read in the video. Look for text cut off at an
   edge, a caption standing on the app, two things asking for attention, a callout covering what it points at, and a
   beat without a move.
4. **The motion strips.** `npm run demo:check -- --cut long --scene 03-agents-claim --strip 2.6` writes
   `out/long-03-agents-claim.strip-2.6.png`: the twelve frames from 2.6 s, across the first punch-in (it starts at
   frame 80, 2.67 s). Read it for the blur of the fast frames (soft, but the board's shape still there), the overshoot
   (a few px past, then back) and the landing frame, which has to be sharp.
5. **One frame.** `npm run demo:render -- --cut long --scene 03-agents-claim --from 8 --to 10 --scale 2 --frames-dir
out/push` keeps the pictures of a part at twice the size, for a closer look.

## 8. What this scene settled for the others

- **The short cut frames the desktop board, close.** A phone-size frame shows one column at a time (the board scrolls
  sideways from column to column), so the card's move from Todo to In Progress would be a scroll, not a move. The
  desktop board with the camera on the card and the top of In Progress shows both columns at 1.5× and the move itself;
  the punch-in to 3× then makes the run line 33 px high.
- **The push stays at 3 %.** Two seconds of a hold at `--scale 2`, the card's title measured on every frame: its width
  grows by a pixel every two or three frames, without a jump; its position moves by a pixel at most, back and forth,
  which is half a pixel in the video. Letters grow smoothly, so `motion.push.zoom` stays 0.03.
- **The blur is 8.** At 14, the two fastest frames of a punch-in were a soft smear with nothing recognisable in it: the
  blur is the same in every direction, so a lot of it reads as out of focus rather than as speed. At 8 the board's
  columns and cards stay visible in the fastest frame, the next one is nearly sharp and the landing frame is sharp.

## 9. What went wrong on the way

- The card truncated the run's step to a few letters: a desktop card is 288 px wide and the run line holds the time,
  the tokens and the Stop button. The card now puts the step on a line of its own (`RunStatus`'s `stepBelow`), which
  is also better for people.
- The story's `planned` moment already has a run going (#62), so the end showed four green dots instead of three, more
  agents than the board runs at once. The opening world ends that run first.
- The first shot of the short cut framed the whole app: it was given a rectangle computed while rendering, which is
  `null` before the app has started, so it fell back to `'wide'`. Give a shot targets instead: the camera waits for
  them.
- `{ text: '0/4' }` found the first card with four unchecked steps, not the scene's. `{ ticket: 66, text: '0/4' }`
  looks inside one card.
- Every update showed a frame after its sound until it was made `APP_LAG` early.
- The bottom caption stood on cards once the camera was close; hence the scrim.
- A short part with a few loud effects and no music was normalised to −14 LUFS with its peak over −1.5 dB: the mix now
  stops the gain at the peak.
