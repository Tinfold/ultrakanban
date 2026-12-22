import type { ReactNode } from 'react'

/** Classes of the overview tables' cells and rows. */
export const TH_LEFT = 'px-3 py-2 text-left font-medium'
export const TH_RIGHT = 'px-3 py-2 text-right font-medium whitespace-nowrap'
export const TH_STICKY = 'sticky left-0 bg-card px-3 py-2 text-left font-medium sm:static sm:bg-transparent'
export const TD_NUM = 'px-3 py-2 text-right tabular-nums'
export const ROW = 'border-b last:border-0 hover:bg-muted/50'

/** A value that is nothing to look at, such as a zero or a dash. */
export function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground/60">{children}</span>
}

interface DataTableProps {
  /** The header row's cells. */
  head: ReactNode
  /** The body's rows. */
  children: ReactNode
  footer?: ReactNode
  /** For a table inside a card: leaves out its own, and lines its text up with the card's. */
  flush?: boolean
}

/** An overview table, in a card of its own unless it is `flush`. */
export function DataTable({ head, children, footer, flush }: DataTableProps) {
  return (
    <div className={flush ? '-mx-3 overflow-x-auto' : 'overflow-x-auto rounded-xl border bg-card'}>
      <table className="w-full text-[13px]">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">{head}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {footer}
    </div>
  )
}
