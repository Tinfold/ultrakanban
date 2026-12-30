import { planTitle } from './plans.ts'

/**
 * How the description of a report from the create dialog's Bug tab starts. The agent loop and the ultrakanban skill
 * recognise such a report by a description that starts with it, and work it reproduce-first: keep it as it is.
 */
export const BUG_REPORT_PREFIX = '**Bug report:**'

const INTRO = `${BUG_REPORT_PREFIX} reproduce this before fixing it. If it can't be reproduced, ask instead of guessing.`

const CHECKLIST = `- [ ] Reproduce the bug, with a failing test where possible. If it can't be reproduced, ask in a comment and stop
- [ ] Find the cause
- [ ] Fix it
- [ ] Show the cause and proof of the fix in the pull request`

/** What someone says about a bug, in markdown. Only `happened` has to have text. */
export interface BugReport {
  happened: string
  expected: string
  steps: string
}

/** Closes a code block left open (a pasted log, say), which would otherwise swallow everything after it. */
function closeFence(markdown: string) {
  let open: string | null = null
  for (const line of markdown.split('\n')) {
    const [, marker, info] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? []
    if (!marker) continue
    if (!open) open = marker
    else if (marker.startsWith(open) && !info.trim()) open = null
  }
  return open ? `${markdown}\n${open}` : markdown
}

/** The description of a bug report's ticket: what was said, leaving out empty sections, then the steps to work it. */
export function bugDescription({ happened, expected, steps }: BugReport) {
  const sections = [
    ['What happened', happened],
    ['Expected', expected],
    ['Steps to reproduce', steps],
  ].flatMap(([heading, text]) => {
    if (!text.trim()) return []
    // Not `trim`: indentation at the start is markdown too (an indented code block).
    return [`## ${heading}\n\n${closeFence(text.replace(/^(\s*\n)+/, '').trimEnd())}`]
  })
  return [INTRO, ...sections, CHECKLIST].join('\n\n')
}

/** The report's ticket title: the one given, else the first line of what happened. */
export function bugTitle(title: string, happened: string) {
  // Without the lines that open and close code blocks, whose language would otherwise be taken as the title.
  return title.trim() || planTitle('', happened.replace(/^\s*(```|~~~).*$/gm, '')) || 'Bug report'
}
