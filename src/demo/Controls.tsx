import { Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { useSyncExternalStore, type ComponentProps } from 'react'
import type { Player } from './audio/player'
import { CUTS, type CutId } from './config'
import type { Session } from './session'
import { gridAt } from './stage/motion'
import { accent, color, font, hairline, radius, space, type } from './stage/tokens'

type Props = {
  session: Session
  player: Player
  guides: boolean
  onGuides: (on: boolean) => void
  onCut: (cut: CutId) => void
}

/** The preview's controls, drawn outside the stage's box. */
export function Controls({ session, player, guides, onGuides, onCut }: Props) {
  const { playback, cut } = session
  const playing = useSyncExternalStore(playback.subscribe, () => playback.playing)
  const frame = useSyncExternalStore(playback.subscribe, () => playback.globalFrame)
  const { scene, index } = playback.current
  const { bar, beat } = gridAt(frame)
  const sound = useSyncExternalStore(player.subscribe, () => player.enabled)
  const empty = useSyncExternalStore(player.subscribe, () => player.empty)
  return (
    <div
      // A click leaves the keyboard focus alone, so that space goes on to play and pause.
      onMouseDown={(event) => event.preventDefault()}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: space(1.5),
        padding: space(2),
        borderTop: hairline.dark,
        fontFamily: font.sans,
        ...type[22],
        fontWeight: font.weight.label,
        color: color.text.dark,
      }}
    >
      <SceneBar session={session} frame={frame} />
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space(1) }}>
        <ControlButton
          aria-label="Previous scene"
          title="Previous scene (←)"
          onClick={() => playback.jumpTo(Math.max(0, index - 1))}
        >
          <SkipBack />
        </ControlButton>
        <ControlButton
          aria-label={playing ? 'Pause' : 'Play'}
          title={playing ? 'Pause (space)' : 'Play (space)'}
          onClick={() => playback.toggle()}
        >
          {playing ? <Pause /> : <Play />}
        </ControlButton>
        <ControlButton
          aria-label="Next scene"
          title="Next scene (→)"
          disabled={index === playback.scenes.length - 1}
          onClick={() => playback.jumpTo(index + 1)}
        >
          <SkipForward />
        </ControlButton>
        <div data-readout style={{ flex: 1, padding: `0 ${space(1)}px`, fontFamily: font.mono, whiteSpace: 'nowrap' }}>
          {scene.id}
          <span style={{ color: color.muted.dark }}>
            {` · frame ${frame - scene.startFrame}/${scene.frames} · bar ${bar} · beat ${beat}`}
          </span>
        </div>
        {empty && <span style={{ color: color.muted.dark }}>no sound files</span>}
        <ControlButton
          aria-label="Sound"
          aria-pressed={sound}
          title={`Sound ${sound ? 'on' : 'off'} (M)`}
          onClick={() => player.toggle()}
        >
          {sound ? <Volume2 /> : <VolumeX />}
        </ControlButton>
        <ControlButton aria-pressed={guides} onClick={() => onGuides(!guides)}>
          Safe area
        </ControlButton>
        {(Object.keys(CUTS) as CutId[]).map((id) => (
          <ControlButton key={id} aria-pressed={id === cut} onClick={() => id !== cut && onCut(id)}>
            {id === 'long' ? 'Long 16:9' : 'Short 9:16'}
          </ControlButton>
        ))}
      </div>
    </div>
  )
}

/** One segment per scene, as wide as the scene is long. */
function SceneBar({ session: { playback }, frame }: { session: Session; frame: number }) {
  return (
    <div style={{ display: 'flex', gap: 2, height: space(3) }}>
      {playback.scenes.map((scene, i) => {
        const played = Math.min(1, Math.max(0, (frame - scene.startFrame + 1) / scene.frames))
        return (
          <button
            key={scene.id}
            type="button"
            aria-label={`Go to ${scene.id}`}
            aria-current={playback.current.index === i}
            title={`${scene.id} · ${scene.title}`}
            onClick={() => playback.jumpTo(i)}
            style={{ flex: `${scene.frames} 0 0`, minWidth: 0, background: color.track.dark }}
          >
            <div style={{ height: '100%', width: `${played * 100}%`, background: accent }} />
          </button>
        )
      })}
    </div>
  )
}

function ControlButton(props: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...props}
      style={{
        display: 'flex',
        alignItems: 'center',
        height: space(6),
        padding: `0 ${space(1.5)}px`,
        border: hairline.dark,
        borderRadius: radius.sm,
        background: props['aria-pressed'] ? accent : 'transparent',
        opacity: props.disabled ? 0.4 : 1,
      }}
    />
  )
}
