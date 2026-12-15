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

/** An overview table in its card: `head` is the header row's cells, `children` the body's rows. */
export function DataTable({ head, children, footer }: { head: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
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
