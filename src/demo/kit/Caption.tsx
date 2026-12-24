import { useEffect } from 'react'
import { useCut, useFrame, useSceneCaptions, useSceneFrames } from '../stage/clock'
import { readFrames } from '../stage/motion'
import { color, font, motion, space, type } from '../stage/tokens'
import { placeBox, titleRect } from './geometry'
import { blurAt, focusAt, popAt, presence } from './presence'
import { SoundAt, type SoundProp } from './SoundAt'
import type { TypeSize } from './text'
import { useTheme } from './theme'
import { Words } from './Words'

type Props = SoundProp & {
  /** Which of the scene's captions in the storyboard. The first one is larger than those after it. */
  index?: number
  /** Shown instead of the storyboard's. */
  text?: string
  from?: number
  until?: number
  position?: 'top' | 'bottom'
  size?: TypeSize
  /** Frames between one word and the next. */
  stagger?: number
}

/** Words that rise in one after another. */
export function Caption(props: Props) {
  const { index = 0, text, from = 0, until, position = 'bottom', size } = props
  const { stagger = motion.stagger, sound = 'slide-stone' } = props
  const captions = useSceneCaptions()
  const shown = text ?? captions[index]
  const sceneFrames = useSceneFrames()
  const cut = useCut()
  const theme = useTheme()
  const { visible, age, out } = presence(useFrame(), from, until)

  const time = (until ?? sceneFrames) - from
  useEffect(() => {
    if (shown === undefined) {
      console.error(`Caption: the scene has no caption ${index} in this cut`)
    } else if (time < readFrames(shown)) {
      console.warn(`Caption: “${shown}” is shown for ${time} frames, and takes ${readFrames(shown)} to read`)
    }
  }, [shown, index, time])

  if (shown === undefined) return null
  const bounds = titleRect(cut)
  const isTop = position === 'top'
  const point = { x: cut.width / 2, y: isTop ? bounds.y : bounds.y + bounds.height }
  return (
    <>
      <SoundAt frame={from + motion.land} sound={sound} gain={0.5} />
      {visible && (
        <div
          data-kit="caption"
          style={{
            ...placeBox(point, bounds, { x: 0.5, y: isTop ? 0 : 1 }),
            ...type[size ?? (index === 0 ? 72 : 48)],
            fontFamily: font.sans,
            fontWeight: font.weight.display,
            color: color.text[theme],
            textAlign: 'center',
            textWrap: 'balance',
            opacity: 1 - out,
            transform: out > 0 ? `translateY(${-out * space(1)}px) scale(${1 - out * 0.04})` : undefined,
          }}
        >
          <Words
            text={shown}
            wordStyle={(i) => {
              const wordAge = age - i * stagger
              const left = 1 - popAt(wordAge)
              return {
                opacity: focusAt(wordAge),
                filter: blurAt(wordAge),
                transform: left === 0 ? undefined : `translateY(${left * space(1.5)}px) scale(${1 - left * 0.06})`,
              }
            }}
          />
        </div>
      )}
    </>
  )
}
