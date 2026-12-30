/** What the create dialog's forms share about the ticket they file. */
import {
  AGENT_DEFAULTS,
  type Column,
  isClaudeModel,
  type Tag,
  type Ticket,
  type TicketTemplate,
  TODO_COLUMN,
} from '@shared/domain'
import type { CreateTicketInput } from '@shared/schemas'

/** Where a ticket for the agent goes: the column it claims from, else the board's first. */
export const todoColumn = <T extends Pick<Column, 'name'>>(columns: readonly T[]) =>
  columns.find((column) => column.name.toLowerCase() === TODO_COLUMN) ?? columns[0]

/**
 * The model a template's ticket starts with. The templates' models are Claude's, which a board's agent on another model
 * (through an endpoint) can't run, so there it is the board's default (null).
 */
export const templateModel = (template: Pick<TicketTemplate, 'agentModel'>, boardModel: string | null) =>
  isClaudeModel(boardModel ?? AGENT_DEFAULTS.model) ? template.agentModel : null

/**
 * The ids of the board's tags with these names, matched case-insensitively and created when missing. A tag that
 * couldn't be created is left out.
 */
export async function tagIdsFor(
  names: readonly string[],
  tags: readonly Tag[],
  createTag: (input: { name: string }) => Promise<Tag | undefined>,
) {
  const ids: string[] = []
  for (const name of names) {
    const existing = tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase())
    const tag = existing ?? (await createTag({ name }))
    if (tag) ids.push(tag.id)
  }
  return ids
}

interface FilingActions {
  createTicket: (input: CreateTicketInput) => Promise<Ticket | undefined>
  /** Returns the files that failed. */
  uploadAttachments: (ticketId: string, files: File[]) => Promise<File[]>
  updateTicket: (ticketId: string, patch: { assignee: null }) => Promise<Ticket | undefined>
}

/**
 * Creates an unassigned ticket with files. Files can only be uploaded to a ticket that exists, and the agent claims an
 * unassigned one within seconds, so until all of them are there the ticket is assigned to `actor`. If one fails, or
 * unassigning does, it stays theirs (`held`).
 */
export async function createTicketWithFiles(
  { createTicket, uploadAttachments, updateTicket }: FilingActions,
  input: CreateTicketInput,
  files: File[],
  actor: string,
): Promise<{ ticket: Ticket; failed: File[]; held: boolean } | undefined> {
  if (!files.length) {
    const ticket = await createTicket(input)
    return ticket && { ticket, failed: [], held: false }
  }
  const ticket = await createTicket({ ...input, assignee: actor })
  if (!ticket) return undefined
  const failed = await uploadAttachments(ticket.id, files)
  const released = failed.length === 0 && !!(await updateTicket(ticket.id, { assignee: null }))
  return { ticket, failed, held: !released }
}
