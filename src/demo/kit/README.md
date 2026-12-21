# The kit

What the film draws over the app: the background, captions, callouts, the cursor, stamps. `?scene=_kit&guides=1` shows
every component in both themes.

Every component is a pure function of the scene's frame. It takes frames of the scene and positions as plain rectangles
`{ x, y, width, height }` in stage px, and it reads the stage's size and safe area from `useCut()`.

## The look, as rules

- **Type.** Geist only, in two weights (700 for display, 500 for labels), tightly tracked when large. No text shadows,
  no outlines, no capitals for more than two words (the `Stamp` is the exception).
- **Surfaces.** Small panels (callouts, chips, the notification, the terminal) are glass: `tokens.glass`, a hairline
  border and a soft shadow. No hard black borders and no flat, saturated fills.
- **Colour.** Neutral on dark, with one accent: the violet-to-pink gradient, on a caption's accent word, the ring, the
  cursor's ripple and the logo's glow, and nowhere else. Green and red only for success and failure.
- **Air.** Everything sits on the 8 px grid; a caption has 48 px or more of free space around it; at most two things ask
  for attention at once.
- **Sharp.** Everything is text, SVG or CSS, never a bitmap, and stands on whole pixels when it rests.
- **Motion.**
  - Every duration and easing is one of `tokens.motion`: an easing per role, never one curve for everything.
  - Arrivals ease out (`snap`, or `pop` with its small overshoot) within 10 frames. Exits ease in and take half as long
    (`exit`). What is already on screen and moves, eases in and out.
  - An arrival is a move, a scale and an opacity together (type also goes from blurred to sharp), never a bare fade and
    never a jump from nothing. The next thing starts while the one before is still arriving (`stagger`).
  - Only position and scale overshoot: never opacity, colour, a number or the cursor.
  - Nothing eases for longer than half a second, except a camera move. What should hit lands on a beat (a multiple of 15
    frames).
  - Text stays up for its reading time (`readFrames`).
  - Shake and flash are for the film's three or four biggest moments, not for every stamp.

## Timing props

| prop    | what it means                                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `from`  | the frame it starts to arrive (default 0). It has landed, and its sound plays, `motion.land` (3) frames later                                                                              |
| `at`    | for what hits (`TitleCard`, `Stamp`, `Logo`, `Flash`) and for the cursor's stops: the frame it **lands**, with its sound, so put it on a beat. A hit starts `motion.land` frames earlier   |
| `until` | the frame it is gone: its exit ends there. Without it, it stays to the cut                                                                                                                 |
| `sound` | another `SoundId` instead of its own, or `false` for none. The film has at most three sounds a second, so silence most of a `Chips`, a `Counter` or a `Terminal` that stands beside others |

## Components

### `SceneShell`

The background every scene stands on, and its entrance: the content settles from 104 %. No exit, no sound.

- `theme`: `dark` (default) or `light`. The kit inside follows (`useTheme()`).
- `caption`: the slot for captions, which take no part in the entrance. `children`: the content.
- `from`: the frame of the entrance.
- `scrim`: `bottom` or `top` fades the content into the background behind the captions, for captions over the app;
  `scrimUntil` is the frame it has faded out by, for a part of the scene without captions.

```tsx
<SceneShell caption={<Caption until={beats(8)} />}>…</SceneShell>
```

### `Caption`

Words that rise in one after another. Sound: `slide-stone` at a gain of 0.5, once.

- `index` (default 0): which of the scene's captions in the storyboard, in this cut. `text` overrides it.
- `from`, `until`, `sound`. It warns in the console when it is up for less than its reading time.
- `position`: `bottom` (default) or `top`.
- `size`: a step of the type scale. By default 72 for the first caption and 48 for later ones.
- `stagger`: the frames between two words (default `motion.stagger`); 1 for a hook that has to be readable at once.
- A no-break space (`\u00a0`) in the text keeps the words on both sides of it on one line, as a name in a credit.

```tsx
<Caption index={1} from={beats(8)} position="top" />
```

### `TitleCard`

One to three words across the stage, in the largest size that fits. Sound: `slam`.

- `text` (with `*accent*` words), `at`, `until`, `size`, `sound`.
- `impact`: adds a shake and a `Flash`.

```tsx
<TitleCard text="Plan. Ship. *Merge.*" at={beats(4)} impact />
```

### `Callout`

A glass label with a leader to a rectangle: the line draws itself, then the label pops. It takes the first side that has
room (right, left, top, bottom) and never leaves the safe area. Sound: `pop`, when the label lands.

- `text`, `rect`, `from`, `until`, `sound`.
- `side`: chooses the side.

```tsx
<Callout text="what it is doing now" rect={card} from={beats(2)} until={beats(7)} />
```

### `Spotlight`

Dims the stage except for a rounded rectangle. Silent.

- `rect`, `from`, `until`, `padding`.
- `moves`: `{ at, to }[]`, the rectangles it goes on to and the frame it arrives at each.

```tsx
<Spotlight rect={a} moves={[{ at: beats(4), to: b }]} />
```

### `Ring`

An outline in the accent gradient that draws itself, then breathes once. Silent.

- `rect`, `from`, `until`, `padding`.
- `corner`: the corner radius of what it goes around.

### `Sheen`

A band of light that sweeps once across a rectangle, for what has just changed. Silent.

- `rect`, `from`, `corner`.

### `Cursor`

A pointer that travels in a shallow arc and clicks on the frame it arrives. It comes in from a short way off and is on
its first stop at that stop's `at`. After a click it stays for the press and the release before it goes on. Sound:
`click`, on each click.

- `path`: `{ at, to, click? }[]` in the order of `at`. `to` is a point, or a rectangle for its centre.
- `until`, `sound`.

```tsx
<Cursor
  path={[
    { at: beats(2), to: card },
    { at: beats(4), to: button, click: true },
  ]}
/>
```

### `Stamp`

A big, slightly rotated badge in capitals that lands from 130 %. Sound: `slam`.

- `text`, `at`, `until`, `size`, `sound`, `impact` as for `TitleCard`.
- `center`: a point, or the rectangle it lands on. The middle of the safe area by default.
- `tone`: `success` (default), `failure` or `neutral`.

```tsx
<Stamp text="Merged" at={beats(5)} center={card} />
```

### `Flash`

A white flash of 2 frames over the whole stage. Silent.

- `at`

### `Counter`

A number that rolls to its value. It is laid out where you write it, like text, and is as wide as its last value from
the start. Sound: `tick`, at most one every 3 frames.

- `value`, `start` (default 0), `from`, `until`, `size`, `sound`.
- `frames`: how long it rolls (default `motion.count.frames`).
- `format`: writes the number, with its unit.

```tsx
<Counter value={12.4} format={(n) => `$${n.toFixed(2)}`} from={beats(2)} />
```

### `Chips`

A row of glass labels popping in one by one. It wraps when the safe area is too narrow. Sound: `pop`, for each.

- `items` (each different), `from`, `until`, `sound`.
- `center`: a point or a rectangle. `stagger`: the frames between two chips.

### `Terminal`

A glass terminal that types commands and prints output, and scrolls when it is full. Sound: `type`, for every third
character.

- `rect`, `title`, `from`, `until`, `size`, `sound`.
- `lines`: `{ at, type }` is typed and `{ at, print, tone? }` is printed, `at` a frame of the scene. Tones: `success`,
  `failure`, `muted`.

```tsx
<Terminal
  rect={rect}
  lines={[
    { at: beats(1), type: 'npm test' },
    { at: beats(3), print: '184 passed', tone: 'success' },
  ]}
/>
```

### `PhoneNotification`

A banner that drops in from the top of a phone's screen. Sound: `notify`.

- `rect`: the screen. `title`, `text`, `app` (default `ultrakanban`), `from`, `until`, `sound`.

### `Logo`

The mark and the wordmark with a glow behind them: side by side in the long cut, one above the other in the short one.
Sound: `hit`.

- `at`, `until`, `center`, `size`, `sound`.

### `shake(frame, { from, frames?, amplitude? })`

The `{ x, y }` offset of an impact at a frame, in whole stage px, to add to a camera or a `translate`.

```tsx
const { x, y } = shake(useFrame(), { from: beats(4) })
```

## Adding a component

Give its root `data-kit="<its name in kebab-case>"`: the automatic checks find it, its rectangle and its opacity by that,
so put the exit's opacity on the same element. Record its sound with `SoundAt`, take the theme from `useTheme()`, and add
it to `index.ts`, to `scenes/_kit` and to this file.
