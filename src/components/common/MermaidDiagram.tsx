import { TriangleAlertIcon } from 'lucide-react'
import { useDiagram } from '@/hooks/use-diagram'
import type { DiagramResult } from '@/lib/mermaid'
import { cn } from '@/lib/utils'
import { CodeBlockCopyButton } from './CopyButton'
import { DiagramViewerButton } from './DiagramViewer'

/** A drawn diagram. Shrinks to fit down to half its natural size, then scrolls in its own box, like a code block. */
export function DiagramImage({
  diagram,
  className,
}: {
  diagram: Extract<DiagramResult, { ok: true }>
  className?: string
}) {
  return (
    <div className={cn('overflow-x-auto rounded-lg border p-3 contain-inline-size', className)}>
      <div
        className="mx-auto [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
        style={{ minWidth: diagram.width / 2, maxWidth: diagram.width }}
        dangerouslySetInnerHTML={{ __html: diagram.svg }}
      />
    </div>
  )
}

/** Why a diagram can't be drawn. */
export function DiagramError({
  error,
  className,
}: {
  error: Extract<DiagramResult, { ok: false }>
  className?: string
}) {
  return (
    <p role="alert" className={cn('flex items-start gap-1.5 text-xs text-destructive', className)}>
      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      {/* Messages quote arrows like -->, which the font would join into one. */}
      <span className="[font-variant-ligatures:none]">
        {error.line !== null && `Line ${error.line}: `}
        {error.message}
      </span>
    </p>
  )
}

/** A Mermaid diagram from its source, in the app's theme; the source itself until it is drawn, or if it can't be. */
export function MermaidDiagram({ source }: { source: string }) {
  const result = useDiagram(source)

  return (
    <div className="group/code relative">
      {result?.ok ? (
        <>
          {/* On touch screens the buttons always show, so they get a row of their own. */}
          <DiagramImage diagram={result} className="pointer-coarse:pt-10" />
          <DiagramViewerButton
            source={source}
            className="absolute top-1.5 right-8.5 opacity-0 transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          />
        </>
      ) : (
        <>
          {result && <DiagramError error={result} className="mb-1.5" />}
          <pre>
            <code>{source}</code>
          </pre>
        </>
      )}
      <CodeBlockCopyButton getText={() => source} />
    </div>
  )
}
