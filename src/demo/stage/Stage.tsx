import { createElement, useLayoutEffect, useSyncExternalStore } from 'react'
import { CUTS } from '../config'
import { sceneComponent } from '../scenes'
import type { Session } from '../session'
import { runClock, SceneContext, StageContext, useCut } from './clock'
import { PlaceholderScene } from './PlaceholderScene'
import type { SceneInstance } from './playback'
import { accent, color } from './tokens'

/** The box the film plays in, of the cut's size and scaled from its top left corner. */
export function Stage({ session, scale, guides }: { session: Session; scale: number; guides: boolean }) {
  const { cut, playback } = session
  const { width, height } = CUTS[cut]
  const instances = useSyncExternalStore(playback.subscribe, () => playback.instances)

  // Runs after the first scene's own layout effects, which register its loading work.
  useLayoutEffect(() => {
    playback.setMounted()
    return runClock(playback)
  }, [playback])

  return (
    <StageContext value={session}>
      <div
        data-stage
        style={{
          position: 'relative',
          width,
          height,
          overflow: 'clip',
          background: color.background.dark,
          transform: `scale(${scale})`,
          transformOrigin: '0 0',
        }}
      >
        {instances.map((instance, i) => (
          <SceneLayer key={instance.key} instance={instance} visible={i === 0} />
        ))}
        {guides && <SafeArea />}
      </div>
    </StageContext>
  )
}

function SceneLayer({ instance, visible }: { instance: SceneInstance; visible: boolean }) {
  const { id } = useCut()
  const scene = sceneComponent(instance.scene.id, id)
  return (
    <SceneContext value={instance}>
      <div
        data-scene={instance.scene.id}
        inert={!visible}
        // Hidden, but laid out: what it loads must be ready when its turn comes.
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'clip',
          opacity: visible ? 1 : 0,
          zIndex: visible ? 1 : 0,
        }}
      >
        {scene ? createElement(scene) : <PlaceholderScene scene={instance.scene} />}
      </div>
    </SceneContext>
  )
}

function SafeArea() {
  const { safe } = useCut()
  return (
    <div
      data-safe-area
      style={{ position: 'absolute', ...safe, zIndex: 2, border: `2px dashed ${accent}`, pointerEvents: 'none' }}
    />
  )
}
