import type { AppUpdate } from '@shared/domain'

/**
 * Whether the board runs the newest commit the updater knows of: it was built from the checkout's commit, which is
 * origin's. False when any of that is unknown, or the last update failed, so that it can be tried again.
 */
export const isUpToDate = (update: Pick<AppUpdate, 'state' | 'behind' | 'ahead' | 'commit' | 'runningCommit'>) =>
  (update.state === 'idle' || update.state === 'done') &&
  update.behind === 0 &&
  update.ahead === 0 &&
  !!update.commit &&
  update.commit === update.runningCommit
