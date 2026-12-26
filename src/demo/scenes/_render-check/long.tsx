import { useEffect, useState, type ReactNode } from 'react'
import { useAt, useCut, useFrame } from '../../stage/clock'
import { accent, color, font, radius, space, type } from '../../stage/tokens'

/** A page of its own, like the app in its iframe: it counts its animation frames. */
const FRAME_COUNTER = `
  <body style="margin: 0; font: 700 48px monospace; color: white">
    <script>
      let count = 0
      requestAnimationFrame(function tick() {
        document.body.textContent = count++
        requestAnimationFrame(tick)
      })
    </script>
  </body>`

/**
 * Everything the render script has to keep on the video's time, which scenes themselves may not use but the app does.
 * Render it twice to see that the frames are the same (scripts/demo-video/README.md).
 */
export default function RenderCheckScene() {
  const frame = useFrame()
  const { safe } = useCut()
  const [moved, setMoved] = useState(false)
  const [count, setCount] = useState(0)
  const [date, setDate] = useState(() => new Date())

  useAt(30, () => setMoved(true))
  useEffect(() => {
    const interval = setInterval(() => {
      setCount((value) => value + 1)
      setDate(new Date())
    }, 100)
    return () => clearInterval(interval)
  }, [])

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: space(5),
        padding: `${safe.top}px ${safe.right}px ${safe.bottom}px ${safe.left}px`,
        background: color.background.dark,
        color: color.text.dark,
        fontFamily: font.mono,
        ...type[48],
      }}
    >
      <Row label="useFrame">{frame}</Row>
      <Row label="animate-spin">
        {/* One sharp corner, to see which way it points */}
        <div className="animate-spin" style={{ ...box, borderTopRightRadius: 0, background: accent }} />
      </Row>
      <Row label="transition">
        <div
          style={{
            ...box,
            background: accent,
            transform: `translateX(${moved ? space(40) : 0}px)`,
            transition: 'transform 2s linear',
          }}
        />
      </Row>
      <Row label="setInterval">{count}</Row>
      <Row label="iframe">
        <iframe title="Frame counter" srcDoc={FRAME_COUNTER} style={{ width: space(30), height: space(8) }} />
      </Row>
      <Row label="date">{date.toLocaleString()}</Row>
    </div>
  )
}

const box = { width: space(8), height: space(8), borderRadius: radius.md }

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: space(8), gap: space(4) }}>
      <div style={{ width: space(50), color: color.muted.dark }}>{label}</div>
      {children}
    </div>
  )
}
