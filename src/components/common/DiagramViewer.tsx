import { Maximize2Icon, XIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react'
import { type ComponentProps, memo, type MouseEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useDiagram } from '@/hooks/use-diagram'
import { clampScale, fitScale, type Size, wheelZoom, zoomedScroll } from '@/lib/diagram-view'
import type { DiagramResult } from '@/lib/mermaid'
import { cn } from '@/lib/utils'

/** How much a press of a zoom button zooms. */
const STEP = 1.25
/** How far in px a press has to move to drag the diagram, rather than click what is in it. */
const DRAG_THRESHOLD = 4

interface Point {
  x: number
  y: number
}

/** Apart from the zoom, so that zooming never replaces the SVG: a finger's events stay with the element it went down on. */
const Drawing = memo(function Drawing({ svg }: { svg: string }) {
  // Mermaid caps the SVG at its natural width with an inline style.
  return (
    <div
      className="[&>svg]:block [&>svg]:h-auto [&>svg]:w-full [&>svg]:max-w-none!"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
})

function ToolButton({ label, disabled, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      // Not `disabled`, which would drop the focus of someone zooming from the keyboard when they reach the end.
      aria-disabled={disabled || undefined}
      className="aria-disabled:opacity-50"
      {...props}
    />
  )
}

/** The diagram filling the dialog, zoomed with the buttons, ctrl/cmd + wheel or a pinch, moved by dragging or scrolling. */
function ZoomableDiagram({ diagram }: { diagram: Extract<DiagramResult, { ok: true }> }) {
  const viewport = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const dragged = useRef(false)
  const [view, setView] = useState<Size | null>(null)
  /** Null keeps the diagram fitted, also as the view changes size. */
  const [zoom, setZoom] = useState<number | null>(null)
  const fit = view ? fitScale(view, diagram) : 1
  const scale = zoom ?? fit

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    // The border box: a scrollbar appearing mustn't change what "fitted" is.
    const observer = new ResizeObserver(([entry]) => {
      const [box] = entry.borderBoxSize
      setView({ width: box.inlineSize, height: box.blockSize })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  /** Zooms around a point of the window, or the middle of the view. */
  const zoomBy = (factor: number, at?: Point) => {
    const element = viewport.current
    const to = clampScale(scale * factor, fit)
    if (!element || to === scale) return
    const box = element.getBoundingClientRect()
    const anchor = at
      ? { x: at.x - box.left, y: at.y - box.top }
      : { x: element.clientWidth / 2, y: element.clientHeight / 2 }
    const before = {
      left: element.scrollLeft,
      top: element.scrollTop,
      width: element.clientWidth,
      height: element.clientHeight,
    }
    flushSync(() => setZoom(to))
    element.scrollLeft = zoomedScroll({
      scroll: before.left,
      anchor: anchor.x,
      length: diagram.width,
      from: { scale, view: before.width },
      to: { scale: to, view: element.clientWidth },
    })
    element.scrollTop = zoomedScroll({
      scroll: before.top,
      anchor: anchor.y,
      length: diagram.height,
      from: { scale, view: before.height },
      to: { scale: to, view: element.clientHeight },
    })
  }

  // Not React's onWheel, which can't keep the browser from zooming the page.
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      zoomBy(wheelZoom(event.deltaY, event.deltaMode), { x: event.clientX, y: event.clientY })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  })

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    if (pointers.current.size === 0) dragged.current = false
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(event.pointerId)
    if (!last) return
    // A mouse released outside the view, before it dragged.
    if (event.buttons === 0) return void pointers.current.delete(event.pointerId)
    const next = { x: event.clientX, y: event.clientY }
    const element = event.currentTarget
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
    if (other) {
      // A pinch: zoom by how far the fingers moved apart, around the middle of them, and move with that middle.
      dragged.current = true
      pointers.current.set(event.pointerId, next)
      element.scrollLeft -= (next.x - last.x) / 2
      element.scrollTop -= (next.y - last.y) / 2
      const apart = Math.hypot(last.x - other.x, last.y - other.y)
      if (apart > 0) {
        zoomBy(Math.hypot(next.x - other.x, next.y - other.y) / apart, {
          x: (next.x + other.x) / 2,
          y: (next.y + other.y) / 2,
        })
      }
      return
    }
    if (!dragged.current) {
      if (Math.hypot(next.x - last.x, next.y - last.y) < DRAG_THRESHOLD) return
      dragged.current = true
      // Only now: a captured press would send a click on a link to the view instead.
      if (event.pointerType === 'mouse') element.setPointerCapture(event.pointerId)
    }
    pointers.current.set(event.pointerId, next)
    element.scrollLeft -= next.x - last.x
    element.scrollTop -= next.y - last.y
  }

  const onPointerEnd = (event: PointerEvent) => {
    pointers.current.delete(event.pointerId)
  }

  // A drag that started on a link doesn't open it. Enter on a link (no `detail`) always does.
  const onClickCapture = (event: MouseEvent) => {
    if (!dragged.current || event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 border-b py-1.5 pr-1.5 pl-3">
        <DialogTitle className="mr-auto text-sm">Diagram</DialogTitle>
        <ToolButton label="Zoom out" disabled={scale <= clampScale(0, fit)} onClick={() => zoomBy(1 / STEP)}>
          <ZoomOutIcon />
        </ToolButton>
        <output className="w-11 text-center text-xs text-muted-foreground tabular-nums">
          {Math.round(scale * 100)}%
        </output>
        <ToolButton label="Zoom in" disabled={scale >= clampScale(Infinity, fit)} onClick={() => zoomBy(STEP)}>
          <ZoomInIcon />
        </ToolButton>
        <Button type="button" variant="outline" size="sm" className="mr-2" onClick={() => setZoom(null)}>
          Fit
        </Button>
        <DialogClose asChild>
          <ToolButton label="Close">
            <XIcon />
          </ToolButton>
        </DialogClose>
      </div>
      <div
        ref={viewport}
        role="group"
        aria-label="Diagram, drag or scroll to move"
        // Focusable, so that the arrow keys scroll it.
        tabIndex={0}
        className="flex min-h-0 flex-1 cursor-grab touch-none overflow-auto outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={onClickCapture}
        onDragStart={(event) => event.preventDefault()}
      >
        {/* Auto margins centre it, and unlike `justify-center` keep all of it in reach once it is larger. */}
        <div className="m-auto shrink-0 p-3">
          <div style={{ width: Math.floor(diagram.width * scale) }} className={cn(!view && 'invisible')}>
            <Drawing svg={diagram.svg} />
          </div>
        </div>
      </div>
    </>
  )
}

/** Draws the diagram again: the inline one is still on the page, and the ids in each have to be its own. */
function FullSizeDiagram({ source }: { source: string }) {
  const result = useDiagram(source)
  return result?.ok ? (
    <ZoomableDiagram diagram={result} />
  ) : (
    <>
      <DialogTitle className="p-3 text-sm">Diagram</DialogTitle>
      <p role="status" className="px-3 text-muted-foreground">
        {result ? result.message : 'Drawing…'}
      </p>
    </>
  )
}

/** A button that opens the diagram of `source` in a dialog filling almost the whole screen. */
export function DiagramViewerButton({ source, className }: { source: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)

  return (
    <>
      <Button
        ref={button}
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="Open full size"
        aria-haspopup="dialog"
        title="Open full size"
        className={cn('bg-background/80 backdrop-blur-sm', className)}
        onClick={() => setOpen(true)}
      >
        <Maximize2Icon />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          aria-describedby={undefined}
          // The dialog has no trigger of Radix's to return the focus to.
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            button.current?.focus()
          }}
          className="flex h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden p-0 sm:h-[calc(100dvh-2rem)] sm:max-w-[calc(100%-2rem)]"
        >
          <FullSizeDiagram source={source} />
        </DialogContent>
      </Dialog>
    </>
  )
}
