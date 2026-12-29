import { useEffect, useId, useState } from 'react'
import { useTheme } from '@/components/app/theme-context'
import { type DiagramResult, renderDiagram } from '@/lib/mermaid'

/** Draws a Mermaid diagram in the app's theme. Null until `source` is drawn, and for a null `source`. */
export function useDiagram(source: string | null): DiagramResult | null {
  const { resolvedTheme } = useTheme()
  // Only what a CSS selector can hold: the id also prefixes the ids inside the SVG.
  const id = `mermaid-${useId().replace(/[^\w-]/g, '')}`
  const [drawn, setDrawn] = useState<{ source: string; result: DiagramResult } | null>(null)

  useEffect(() => {
    if (source === null) return
    let stale = false
    void renderDiagram(source, id, resolvedTheme).then((result) => {
      if (!stale) setDrawn({ source, result })
    })
    return () => {
      stale = true
    }
  }, [source, id, resolvedTheme])

  // While a theme change is redrawn, the diagram stays as it was; one of another source doesn't.
  return drawn && drawn.source === source ? drawn.result : null
}
