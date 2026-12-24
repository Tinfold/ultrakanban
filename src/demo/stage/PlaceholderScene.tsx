import { FPS } from '../config'
import type { TimelineScene } from '../timeline'
import { useCut, useFrame } from './clock'
import { interpolate, readFrames } from './motion'
import { accentGradient, color, font, motion, space, type } from './tokens'

/** Stands in for a scene that hasn't been made yet, with the storyboard's captions one after the other. */
export function PlaceholderScene({ scene }: { scene: TimelineScene }) {
  const frame = useFrame()
  const { safe } = useCut()
  const { text, start } = captionAt(scene, frame)
  const arrival = interpolate(frame - start, [0, motion.snap.frames], [0, 1], { easing: motion.snap.easing })
  return (
    <div
      data-placeholder
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: space(6),
        padding: `${safe.top}px ${safe.right}px ${safe.bottom}px ${safe.left}px`,
        background: color.background.dark,
        color: color.text.dark,
        fontFamily: font.sans,
      }}
    >
      <div>
        <div style={{ ...type[36], fontFamily: font.mono, fontWeight: font.weight.label, color: color.muted.dark }}>
          {scene.id}
        </div>
        <div style={{ ...type[72], marginTop: space(2), fontWeight: font.weight.display }}>{scene.title}</div>
      </div>
      <div
        style={{
          ...type[112],
          fontWeight: font.weight.display,
          opacity: arrival,
          transform: `translateY(${(1 - arrival) * space(6)}px)`,
        }}
      >
        {text.split('*').map((part, i) => (
          <span key={i} style={i % 2 === 1 ? accentText : undefined}>
            {part}
          </span>
        ))}
      </div>
      <div style={{ ...type[48], fontWeight: font.weight.label, color: color.muted.dark }}>
        {scene.frames / FPS} seconds
      </div>
    </div>
  )
}

const accentText = { backgroundImage: accentGradient, backgroundClip: 'text', color: 'transparent' }

/** The caption on screen at a frame: each gets a share of the scene that fits how long it takes to read. */
function captionAt({ captions, frames }: TimelineScene, frame: number) {
  const total = captions.reduce((sum, text) => sum + readFrames(text), 0)
  let start = 0
  for (const text of captions.slice(0, -1)) {
    const end = start + Math.round((frames * readFrames(text)) / total)
    if (frame < end) return { text, start }
    start = end
  }
  return { text: captions[captions.length - 1], start }
}
