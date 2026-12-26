/** The story's boards, by the id in their URL. */
export const BOARD = 'lumen'
export const API_BOARD = 'lumen-api'
export const WEBSITE_BOARD = 'lumen-website'

/** The "Offline mode" plan, on the Lumen board. */
export const PLAN = 'offline-mode'

/** Who uses the app: give it to `AppFrame` as its `actor`. */
export const PERSON = 'Maya'

/** Ids of the Lumen board's tickets that scenes show. Their numbers are in `NUMBERS`. */
export const TICKETS = {
  // On the board before the plan
  notebookPdf: 'notebook-pdf',
  proration: 'proration',
  invoices: 'invoices',
  invoiceList: 'invoice-list',
  invoiceDownload: 'invoice-download',
  invoiceStates: 'invoice-states',
  scrollJump: 'scroll-jump',
  bigNotebooks: 'big-notebooks',
  pastedTables: 'pasted-tables',
  trashTypo: 'trash-typo',
  // The plan's, in the order of its second revision
  localStore: 'local-store',
  connection: 'connection',
  appShell: 'app-shell',
  offlineQueue: 'offline-queue',
  offlineBadge: 'offline-badge',
  pinNotebooks: 'pin-notebooks',
  syncEngine: 'sync-engine',
  conflicts: 'conflicts',
  tourStep: 'tour-step',
  // Filed while the plan was worked
  evictNotes: 'evict-notes',
  offlineImages: 'offline-images',
} as const

export type TicketKey = keyof typeof TICKETS

/** The same tickets' numbers, for `{ ticket: NUMBERS.syncEngine }` as a camera's or a click's target. */
export const NUMBERS: Readonly<Record<TicketKey, number>> = {
  notebookPdf: 49,
  proration: 53,
  invoices: 55,
  invoiceList: 56,
  invoiceDownload: 57,
  invoiceStates: 58,
  scrollJump: 59,
  bigNotebooks: 60,
  pastedTables: 62,
  trashTypo: 63,
  localStore: 64,
  connection: 65,
  appShell: 66,
  offlineQueue: 67,
  offlineBadge: 68,
  pinNotebooks: 69,
  syncEngine: 70,
  conflicts: 71,
  tourStep: 72,
  evictNotes: 73,
  offlineImages: 74,
}
