import { Caption, SceneShell } from '../../kit'
import { Bulk } from './Bulk'
import { Boards } from './Boards'
import { Files } from './Files'
import { Phone } from './Phone'
import { STARTS } from './shared'

/*
 * The long cut, 8 seconds: four beats of one bar each, joined by hard cuts on the bar lines. Each beat is the real app
 * in an `AppFrame` of its own, loaded while the scene is mounted early, and only the one whose bar it is is shown.
 * The scene stays in the dark theme.
 */

/** The first caption over the first two beats, the second from the third: it lists them all. */
const SECOND = STARTS.phone

export default function EverydayLong() {
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={SECOND} />
          <Caption index={1} from={SECOND} />
        </>
      }
    >
      <Bulk />
      <Files />
      <Phone />
      <Boards />
    </SceneShell>
  )
}
