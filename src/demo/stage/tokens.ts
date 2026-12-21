import { easeInCubic, easeInOutCubic, easeOutBack, easeOutCubic, easeOutExpo, linear, POP_SPRING } from './motion'

/*
 * The look of everything the demo draws itself. The frame, the kit and the scenes take every size, colour, radius,
 * shadow and duration from here. Sizes are stage px, durations are frames. A token that differs between the themes has
 * a `dark` and a `light` value.
 */

export type Theme = 'dark' | 'light'
type Themed<T> = Record<Theme, T>

/** The app's own fonts (src/index.css). `display` is for display type, `label` for labels: no other weight is used. */
export const font = {
  sans: 'var(--font-sans)',
  mono: 'var(--font-mono)',
  weight: { display: 700, label: 500 },
} as const

const typeStyle = (fontSize: number) => ({
  fontSize,
  lineHeight: fontSize >= 48 ? 1.1 : 1.4,
  letterSpacing: fontSize >= 48 ? '-0.03em' : 'normal',
})

/** The type scale: each step is a style to spread, such as `...type[112]`. */
export const type = {
  160: typeStyle(160),
  112: typeStyle(112),
  72: typeStyle(72),
  48: typeStyle(48),
  36: typeStyle(36),
  28: typeStyle(28),
  22: typeStyle(22),
} as const

/** Distances are multiples of 8. */
export const space = (n: number) => n * 8

export const radius = { sm: 12, md: 20, lg: 28 } as const

export const color = {
  background: { dark: '#0a0a0a', light: '#ffffff' },
  text: { dark: '#fafafa', light: '#0a0a0a' },
  muted: { dark: '#a1a1a1', light: '#737373' },
  /** The empty part of a progress bar. */
  track: { dark: 'rgb(255 255 255 / 0.12)', light: 'rgb(0 0 0 / 0.08)' },
  /** Only for what went well and what failed. */
  success: { dark: '#34d399', light: '#047857' },
  failure: { dark: '#f87171', light: '#b91c1c' },
  /** What a spotlight lays over the rest of the stage. */
  dim: { dark: 'rgb(0 0 0 / 0.64)', light: 'rgb(10 10 10 / 0.4)' },
  /** The faint grid of a scene's background, and the shade at its edges. */
  grid: { dark: 'rgb(255 255 255 / 0.035)', light: 'rgb(0 0 0 / 0.04)' },
  vignette: { dark: 'rgb(0 0 0 / 0.6)', light: 'rgb(0 0 0 / 0.06)' },
} satisfies Record<string, Themed<string>>

/** A value for `border`. */
export const hairline: Themed<string> = {
  dark: '1px solid rgb(255 255 255 / 0.1)',
  light: '1px solid rgb(0 0 0 / 0.08)',
}

/** Values for `boxShadow`: `window` is a tight dark layer and a wide, soft one; `float` is for small panels. */
export const shadow = {
  window: {
    dark: '0 4px 12px rgb(0 0 0 / 0.6), 0 48px 128px rgb(0 0 0 / 0.55)',
    light: '0 4px 12px rgb(0 0 0 / 0.14), 0 48px 128px rgb(0 0 0 / 0.18)',
  },
  float: {
    dark: '0 8px 32px rgb(0 0 0 / 0.45)',
    light: '0 8px 32px rgb(0 0 0 / 0.12)',
  },
} satisfies Record<string, Themed<string>>

/** Tailwind's violet-500 (the app's plan lane) and pink-500: the film's only colours beside the app's own. */
export const accent = 'oklch(60.6% 0.25 292.717)'
export const accentEnd = 'oklch(65.6% 0.241 354.308)'
export const accentGradient = `linear-gradient(90deg, ${accent}, ${accentEnd})`

/** The soft lights of a scene's background: the accent's two colours, very thin. */
export const glow = {
  violet: { dark: 'oklch(60.6% 0.25 292.717 / 0.2)', light: 'oklch(60.6% 0.25 292.717 / 0.12)' },
  pink: { dark: 'oklch(65.6% 0.241 354.308 / 0.12)', light: 'oklch(65.6% 0.241 354.308 / 0.08)' },
} satisfies Record<string, Themed<string>>

/** The band of light of a sheen. On a light surface only its soft edges show. */
export const sheen: Themed<string> = {
  dark: 'linear-gradient(100deg, transparent, rgb(255 255 255 / 0.22), transparent)',
  light:
    'linear-gradient(100deg, transparent, rgb(0 0 0 / 0.07), rgb(255 255 255 / 0.9), rgb(0 0 0 / 0.07), transparent)',
}

/** The film's white flash: its opacity is `motion.flash.opacity`. */
export const flashColor = '#ffffff'

/** Widths of drawn lines. */
export const stroke = { hair: 2, ring: 4 } as const

/** The height of the cursor: 1.5 times a real pointer's 24 px. */
export const cursorSize = 36

/** A translucent panel for callouts and chips: a style to spread. */
export const glass: Themed<{ background: string; backdropFilter: string }> = {
  dark: { background: 'rgb(23 23 23 / 0.6)', backdropFilter: 'blur(24px)' },
  light: { background: 'rgb(255 255 255 / 0.65)', backdropFilter: 'blur(24px)' },
}

/**
 * Durations in frames, with the easing each kind of move always uses. Position and scale may overshoot; opacity,
 * colour, numbers and the cursor never do.
 */
export const motion = {
  // Arrivals
  snap: { frames: 8, easing: easeOutExpo },
  /** The settings of `spring()`: a damping ratio of 0.75. `frames` is when it has come to rest. */
  pop: { frames: 12, ...POP_SPRING },
  // Exits: half an arrival
  exit: { frames: 4, easing: easeInCubic },
  /** Between the words of a caption or the items of a list. */
  stagger: 2,
  /** How an arrival goes from clear to solid and, for type, from blurred (stage px) to sharp. */
  focus: { frames: 4, blur: 6, easing: easeOutCubic },
  /** An arrival has landed this many frames after it starts: nine tenths of `snap` are done. Its sound plays there. */
  land: 3,
  /** The content of a scene, right after the cut. */
  enter: { frames: 6, scale: 1.04, easing: easeOutExpo },
  // Annotations
  /** A leader line. */
  draw: { frames: 6, easing: easeOutExpo },
  /** The outline of a ring, then its one breath. */
  trace: { frames: 10, easing: easeInOutCubic },
  breathe: { frames: 15, easing: easeInOutCubic },
  sheen: { frames: 12, easing: easeInOutCubic },
  /** A number rolling to its value. */
  count: { frames: 15, easing: easeOutExpo },
  /** Typing in a terminal: a character every `frames`, a key sound every `soundEvery` characters. */
  type: { frames: 1, soundEvery: 3 },
  // Impacts
  shake: { frames: 3, amplitude: 8 },
  flash: { frames: 2, opacity: 0.15 },
  // Camera
  punchIn: { frames: 10, easing: easeOutExpo },
  pullBack: { frames: 14, easing: easeInOutCubic },
  glide: { frames: 16, easing: easeInOutCubic },
  /** A slow zoom over a whole hold, so it has no length of its own. Linear is for this and progress bars only. */
  push: { zoom: 0.03, easing: linear },
  /** The most blur, in stage px, on the app frame at the fastest frame of a camera move; 0 switches it off. */
  blur: 14,
  // Cursor
  /** A short way. */
  hop: { frames: 14, easing: easeInOutCubic },
  /** The width of the stage. */
  cross: { frames: 24, easing: easeInOutCubic },
  press: { frames: 2, scale: 0.88, easing: easeInCubic },
  release: { frames: 5, easing: easeOutBack },
  ripple: { frames: 16, easing: easeOutExpo },
  /** The most blur, in stage px, along the cursor's way at its fastest. */
  cursorBlur: 4,
  /** The least time a result stays on screen, at rest, before the next action or the cut. */
  settle: 12,
} as const
