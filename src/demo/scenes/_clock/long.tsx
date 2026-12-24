import { playSound, useSound } from '../../audio/cues'
import { FPS } from '../../config'
import { useAt, useCut, useFrame, useGlobalFrame, useSceneFrames } from '../../stage/clock'
import { beats, gridAt, interpolate, spring } from '../../stage/motion'
import { accent, accentGradient, color, font, motion, radius, space, type } from '../../stage/tokens'

const BOX = space(20)

/** Shows that the clock, the motion helpers and the sound cues work. Open it with ?scene=_clock. */
export default function ClockScene() {
  const frame = useFrame()
  const sceneFrames = useSceneFrames()
  const { bar, beat } = gridAt(useGlobalFrame())
  const { id, width, safe } = useCut()
  const track = width - safe.left - safe.right - BOX

  useAt(beats(4), () => {
    console.log(`_clock: useAt ran at frame ${beats(4)}`)
    playSound('pop', { gain: 0.5 })
  })

  const glide = interpolate(frame, [0, sceneFrames / 2, sceneFrames - 1], [0, track, 0], motion.glide)
  const pop = spring({ frame: frame % beats(4), fps: FPS, ...motion.pop })

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: space(6),
        padding: `${safe.top}px ${safe.right}px ${safe.bottom}px ${safe.left}px`,
        background: color.background.dark,
        color: color.text.dark,
        fontFamily: font.sans,
      }}
    >
      <div style={{ ...type[id === 'long' ? 160 : 112], fontFamily: font.mono, fontWeight: font.weight.display }}>
        <div>frame {frame}</div>
        <div>bar {bar}</div>
        <div>beat {beat}</div>
      </div>
      <div
        style={{
          width: BOX,
          height: BOX,
          borderRadius: radius.lg,
          background: accentGradient,
          transform: `translateX(${glide}px)`,
        }}
      />
      <div
        style={{
          width: BOX,
          height: BOX,
          borderRadius: radius.lg,
          background: accent,
          transform: `translateX(${pop * track * 0.9}px)`,
        }}
      />
      {Array.from({ length: Math.ceil(sceneFrames / beats(1)) }, (_, i) => (
        <Tick key={i} frame={beats(i)} />
      ))}
    </div>
  )
}

function Tick({ frame }: { frame: number }) {
  useSound(frame, 'tick')
  return null
}
