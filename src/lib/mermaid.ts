/** The app's theme as a diagram is drawn in it. */
export type DiagramTheme = 'light' | 'dark'

export type DiagramResult =
  | { ok: true; svg: string; /** The diagram's natural size in px. */ width: number; height: number }
  | {
      ok: false
      message: string
      /** The line of the source the error is on (1-based), if it is on one. */ line: number | null
    }

type MermaidModule = typeof import('mermaid')

let loading: Promise<MermaidModule> | null = null

/** Loads Mermaid once, on the first diagram. A failed load is forgotten, so that the next diagram tries again. */
function loadMermaid(): Promise<MermaidModule> {
  loading ??= import('mermaid').then(
    (module) => {
      module.default.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        imageLabels: false,
        // What a diagram's front matter and directives can't set, beside what Mermaid never lets them (securityLevel, …).
        secure: ['theme', 'themeVariables', 'themeCSS'],
      })
      return module
    },
    (error: unknown) => {
      loading = null
      throw error
    },
  )
  return loading
}

/**
 * Opens links in a new tab, without a referrer, and drops the source of images that aren't inline: a flowchart's image
 * nodes (`A@{ img: "https://…" }`) load theirs even with `imageLabels` off. Mermaid escapes `<`, `>` and `"` in what it
 * writes, so a tag ends at the first `>`, and an attribute's value at the first `"`.
 */
const secureTags = (svg: string) =>
  svg
    .replace(
      /<a\b[^>]*>/g,
      (tag) => `${tag.replace(/ (?:target|rel)="[^"]*"/g, '').slice(0, -1)} target="_blank" rel="noreferrer">`,
    )
    .replace(/<image\b[^>]*>/g, (tag) => tag.replace(/ href="(?!data:)[^"]*"/g, ''))

/**
 * Draws a Mermaid diagram as SVG in the app's theme, whatever theme the diagram asks for. `id` becomes the SVG's id and
 * the prefix of the ids in it, so each diagram on a page needs its own. Never rejects: a diagram that can't be drawn,
 * or Mermaid failing to load, is a result with a message.
 */
export async function renderDiagram(source: string, id: string, theme: DiagramTheme): Promise<DiagramResult> {
  let mermaid: MermaidModule
  try {
    mermaid = await loadMermaid()
  } catch {
    return { ok: false, message: 'The diagram library could not be loaded.', line: null }
  }
  try {
    const { svg, width, height } = await mermaid.default.render(id, source, {
      config: { theme: theme === 'dark' ? 'dark' : 'default' },
    })
    return { ok: true, svg: secureTags(svg), width, height }
  } catch (error) {
    if (!(error instanceof mermaid.MermaidError)) return { ok: false, message: String(error), line: null }
    // An error without diagnostics (an unknown diagram type, text over a limit) has no place, and says line 1.
    return { ok: false, message: error.shortMessage, line: error.diagnostics.length > 0 ? error.line : null }
  }
}
