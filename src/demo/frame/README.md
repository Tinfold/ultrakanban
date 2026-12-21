# The app's frame

`AppFrame` shows the real app on mock data, as a pane on the stage. The app runs in an iframe (`demo-app.html`), so its
layout follows the pane's size and its dialogs and menus stay inside. `scenes/_frame` is an example of everything below.

```tsx
const [world] = useState(makeWorld) // see ../mock/README.md
const app = useFrameHandle('app')
const camera = useCamera('app', [
  { at: 0, to: 'wide' },
  { at: beats(4), to: { ticket: 12 } },
])
useAt(beats(8), () => app.click({ ticket: 12 }))
return <AppFrame id="app" {...PHONE} world={world} route="/b/board-1" camera={camera} />
```

| File                  | What it has                                                                 |
| --------------------- | --------------------------------------------------------------------------- |
| `AppFrame.tsx`        | `AppFrame`: the pane with the iframe                                        |
| `sizes.ts`            | `PHONE` and `DESKTOP`                                                       |
| `camera.ts`           | `cameraOn`, `project`, the moves and the blur: plain maths, unit tested     |
| `use-camera.ts`       | `useCamera`, `useSafeArea`                                                  |
| `use-frame-handle.ts` | `useFrameHandle`: where things are in the app, and what a person does there |
| `targets.ts`          | How an element of the app is found                                          |
| `actions.ts`          | The DOM events of the actions                                               |
| `frame-store.ts`      | What these share about one frame of a scene                                 |
| `app-entry.tsx`       | The iframe's own entry: the mock API, the storage, then the app             |

## `AppFrame`

| prop                | what it is                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `id`                | its name within the scene, for the two hooks                                               |
| `width`, `height`   | the app's viewport in CSS px: `PHONE` (430×760) or `DESKTOP` (1280×720), spread            |
| `camera`            | `{ x, y, scale }` in stage px: from `useCamera`, or any value                              |
| `tilt`              | `{ x, y }` in degrees, see below                                                           |
| `world`, `handlers` | for the mock API                                                                           |
| `route`             | the path the app opens at                                                                  |
| `theme`             | `dark` (default) or `light`: the app's theme and the pane's edge and shadow                |
| `actor`             | the name of the person using the app (default `me`)                                        |
| `storage`           | more of the app's stored settings, by the keys of `src/lib/storage.ts`, as values not JSON |
| `scrollTo`          | a target brought to the middle of what it scrolls in before the app counts as started      |

- What the app starts with is read once. Change the world with `update` afterwards.
- `scrollTo` is for a board wider than the frame: `scrollTo={column('Review')}` (from `targets.ts`) has the board
  scrolled sideways to Review on frame 0 and for the camera's first shot. A scroll from a `useAt` at frame 0 would only
  be drawn on frame 1, after the first shot was measured.
- The app's own CSS animations and transitions (a dialog fading in, a menu zooming) run on the scene's clock: each is
  paused and set to the time since the frame it appeared on, so it takes the same frames every time. What is already
  there when the scene starts, such as a dialog its route opens while the scene is mounted early, is shown as it ends.
- Starting it is loading work of the scene, done when the app has drawn its first data and stopped changing.
- Every frame has a `localStorage` of its own, in memory. Frames don't change each other's theme, each one starts clean,
  and the browser's real storage is never touched.
- Its wrapper has `data-app-frame` (the id) and `data-camera-scale` (the current scale).
- To stay sharp, the app is drawn again at each scale. Don't put `will-change` or a 3D transform of your own around
  a frame.

## The camera

A camera says where the frame stands: the stage position of its top left corner, and its scale.
`cameraOn(rect, { area, padding?, maxScale? })` fits a rectangle of the frame into an area of the stage, in its middle,
at a scale of at most 3. `useSafeArea()` is the area `useCamera` takes by default: the cut's stage less its safe area.

`useCamera(id, shots)` gives the camera of the current frame. A shot is `{ at, to }`, in the order of `at` (frames of the
scene), with these options:

| option                        | what it does                                                                                                                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `to`                          | `'wide'` (the whole frame), a target (below), a list of targets (the rectangle around them all), or a rectangle of the frame; `null` waits, for a rectangle worked out from the app before it has started |
| `move`, `frames`              | another move or length than the usual one                                                                                                                                                                 |
| `push: false`                 | the camera stands still after this shot                                                                                                                                                                   |
| `area`, `padding`, `maxScale` | as for `cameraOn`                                                                                                                                                                                         |

The first shot is where the camera starts. A target is measured once, on the frame its move starts. If the app doesn't
have it yet, the camera waits for it and says so in the console. A change made with `update` or a click is drawn a moment
later, so leave it a few frames before a shot of what it changes.

### The moves

```tsx
{ at: 60, to: { ticket: 12 } }                                   // punchIn: closer than the last shot
{ at: 120, to: { ticket: 13 } }                                  // glide: at the same scale
{ at: 120, to: { ticket: 30 }, frames: 20 }                      // a longer glide, for a longer way (12 to 20)
{ at: 180, to: 'wide' }                                          // pullBack: wider than the last shot
{ at: 240, to: { role: 'dialog' }, move: 'cut' }                 // cut: there at once
{ at: 240, to: 'wide', push: false }                             // no push after it
```

| move       | frames | what it is                                                                               |
| ---------- | ------ | ---------------------------------------------------------------------------------------- |
| `punchIn`  | 10     | the zoom onto what a beat is about; goes 3 % of its way too far and settles              |
| `pullBack` | 14     | back to a wider shot                                                                     |
| `glide`    | 16     | a pan at the scale the camera has. It doesn't zoom, so a much bigger target is cut off.  |
| `cut`      | 0      | a cut inside a scene                                                                     |
| `push`     |        | not a move to ask for: the 3 % zoom from where a move lands to where the next one starts |

The lengths and easings are those of `motion` in `../stage/tokens.ts`. Scales within 5 % of each other count as the same.

During a `punchIn`, `pullBack` and `glide` the frame is blurred in proportion to how far its fastest corner travels until
the next frame. A punch-in to twice the size over the whole stage reaches `motion.blur`; a smaller one gets less. At rest
and in a push the style is `filter: none`. A `motion.blur` of 0 switches it off.

### Tilt

`tilt={{ x: 8, y: -18 }}` turns the frame in 3D around its middle, for wide establishing shots. `rect()` doesn't know
about it, so a beat with a callout, a ring or the cursor has no tilt. Bring it to 0 before the punch-in:

```tsx
const tilt = interpolate(frame, [beats(2), beats(4) - motion.settle], [1, 0], motion.glide)
<AppFrame tilt={{ x: 8 * tilt, y: -18 * tilt }} … />
```

## `useFrameHandle(id)`

The component using it renders on every frame. Read rectangles while rendering; call actions from `useAt`.

| method                           | what it does                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `rect(target)`                   | where it is on the stage, or `null` when the app doesn't have it                      |
| `rectInFrame(target)`            | the same in the frame's own px, for camera maths                                      |
| `click(target)`, `hover(target)` | the mouse, in the middle of the element                                               |
| `type(target, text, n?)`         | makes the first `n` characters of `text` (default all) the content of a text field    |
| `press(key, modifiers?)`         | a key where the focus is: `'c'`, `'/'`, `'Escape'`, `('ArrowRight', { shift: true })` |
| `navigate(path)`                 | goes to another page of the app without loading it anew                               |
| `scrollTo(target or y)`          | brings an element to the middle, or scrolls the page (or the open dialog) down to `y` |
| `update(fn)`                     | changes the world, which reaches the app as a live update                             |

The app draws what an action or an `update` changes on the next frame (`APP_LAG`): make it `APP_LAG` frames before the
beat its result should land on, and play its sound on the beat.

### Targets

| target                              | what it finds                                                                |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| `'main section'`                    | a CSS selector                                                               |
| `{ text: 'Add ticket' }`            | the smallest element with this text: exactly, or else as a part of its text  |
| `{ role: 'button', name: 'Theme' }` | by ARIA role and accessible name, found the same way; `name` can be left out |
| `{ ticket: 12 }`                    | a ticket's card on the board, by its number                                  |
| `{ ticket: 12, text: '2/4' }`       | the smallest element with this text inside that card, found as `text` is     |

`column('Review')` is the selector of a column of the board.

Of several, it is the first one that is visible and not behind an open dialog. Case doesn't matter.

### Limits

- A CSS `:hover` style only follows the real mouse, so `hover` shows what the app does in code (tooltips, after their
  usual delay) but no hover colours.
- An action on something that isn't there fails with an error in the console, and the film goes on.
- The app reacts after the action has returned: a dialog that a click opens is there for the next frame's actions, not
  for the same `useAt`.
- What the app saves needs a handler that answers as the server does. Typing in a ticket's description sends
  `PATCH /tickets/:id`, and without one the app shows an error toast.
- Key presses are events only: Enter doesn't press a focused button, and typing goes through `type`.
- A link out of the app (a pull request on GitHub) really opens.
- Focus rings are only drawn around text fields, as for somebody who uses the mouse.
- In the preview the real mouse doesn't reach the app, and real keys go to the preview.
