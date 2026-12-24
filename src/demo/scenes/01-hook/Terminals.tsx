import { Terminal } from '../../kit'
import { useCut, useFrame } from '../../stage/clock'
import { jitter, linesOf, stackScale, WINDOWS } from './windows'

export function Terminals({ until }: { until: number }) {
  const frame = useFrame()
  const cut = useCut()
  if (frame >= until) return null
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        transform: `scale(${stackScale(frame)})`,
        transformOrigin: `${cut.width / 2}px ${cut.height / 2}px`,
      }}
    >
      {WINDOWS.map((window, i) => {
        if (frame < window.start) return null
        const { x, y, turn } = jitter(frame, i)
        const centre = `${window.x + window.width / 2}px ${window.y + window.height / 2}px`
        return (
          <div
            key={window.title}
            style={{
              position: 'absolute',
              inset: 0,
              transform: `translate(${x}px, ${y}px) rotate(${window.tilt + turn}deg)`,
              transformOrigin: centre,
            }}
          >
            <Terminal
              rect={{ x: window.x, y: window.y, width: window.width, height: window.height }}
              title={window.title}
              from={window.start}
              size={36}
              // Their typing would be most of the film's sounds: the windows' own slam is the scene's.
              sound={false}
              lines={linesOf(window, i, until)}
            />
          </div>
        )
      })}
    </div>
  )
}
