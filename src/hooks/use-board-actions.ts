import { plural } from '@/lib/format'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { toast } from 'sonner'
import type { BoardDetail, MergeMethod, Ticket } from '@shared/domain'
import type { CreateColumnInput, CreateEpicInput, CreateTagInput, CreateTicketInput } from '@shared/schemas'
import { readActor } from '@/lib/actor'
import { ApiError, api, errorMessage } from '@/lib/api'
import * as updates from '@/lib/board-updates'
import { ticketRef } from '@/lib/format'
import { pendingDeletes, UNDO_DELAY } from '@/lib/pending-deletes'
import { queryKeys } from './queries'

// Deletes still waiting for their undo toast to close are sent before the page goes away.
window.addEventListener('pagehide', () => pendingDeletes.flush())

export type BoardActions = ReturnType<typeof useBoardActions>

/**
 * All mutations for one board. Each applies an optimistic update to the cached board (when possible),
 * rolls it back and shows a toast on failure, and refetches afterwards.
 */
export function useBoardActions(boardId: string) {
  const queryClient = useQueryClient()

  return useMemo(() => {
    const boardKey = queryKeys.board(boardId)

    const refreshTicketFeeds = (ticketId: string) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.attachments(ticketId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activity(ticketId) }),
      ])

    const update = (fn: (detail: BoardDetail) => BoardDetail) =>
      queryClient.setQueryData<BoardDetail>(boardKey, (detail) => detail && fn(detail))

    /**
     * @param optimistic applied to the cache before the request is sent
     * @param reconcile applied to the cache with the server response (e.g. to add a created entity right away)
     * @param handled returns true for errors the caller reports itself, so no toast is shown for them
     */
    async function run<R>(
      request: () => Promise<R>,
      optimistic?: (detail: BoardDetail) => BoardDetail,
      reconcile?: (detail: BoardDetail, result: R) => BoardDetail,
      handled?: (error: unknown) => boolean,
    ) {
      const previous = queryClient.getQueryData<BoardDetail>(boardKey)
      if (optimistic && previous) {
        void queryClient.cancelQueries({ queryKey: boardKey })
        queryClient.setQueryData(boardKey, optimistic(previous))
      }
      try {
        const result = await request()
        if (reconcile) update((detail) => reconcile(detail, result))
        return result
      } catch (error) {
        if (optimistic && previous) queryClient.setQueryData(boardKey, previous)
        if (!handled?.(error)) toast.error(errorMessage(error))
        return undefined
      } finally {
        void queryClient.invalidateQueries({ queryKey: boardKey })
        void queryClient.invalidateQueries({ queryKey: queryKeys.boards })
      }
    }

    /** With `pullRequest`, the comment is posted on the ticket's pull request too. */
    const addComment = async (ticketId: string, body: string, pullRequest = false) => {
      const comment = await run(() => api.addComment(ticketId, body, pullRequest))
      await queryClient.invalidateQueries({ queryKey: queryKeys.activity(ticketId) })
      return comment
    }

    /** Asks the agent run working the ticket to stop, showing it as stopping right away. */
    const requestStop = async (ticketId: string) => {
      const ticket = await run(
        () => api.stopRun(ticketId),
        (d) => updates.requestStop(d, ticketId, readActor()),
        updates.addTicket,
      )
      await queryClient.invalidateQueries({ queryKey: queryKeys.activity(ticketId) })
      return ticket
    }

    return {
      updateBoard: (patch: updates.BoardPatch) => {
        const { reviewColumnId, doneColumnId, ...fields } = patch
        const input = {
          ...fields,
          reviewColumn: reviewColumnId,
          doneColumn: doneColumnId,
        }
        return run(
          () => api.updateBoard(boardId, input),
          (d) => updates.patchBoard(d, patch),
        )
      },

      createColumn: (input: CreateColumnInput) =>
        run(() => api.createColumn(boardId, input), undefined, updates.addColumn),
      updateColumn: (columnId: string, patch: updates.ColumnPatch) =>
        run(
          () => api.updateColumn(columnId, patch),
          (d) => updates.patchColumn(d, columnId, patch),
        ),
      moveColumn: (columnId: string, position: number) =>
        run(
          () => api.moveColumn(columnId, position),
          (d) => updates.moveColumn(d, columnId, position),
        ),
      deleteColumn: (columnId: string, moveTicketsTo?: string) =>
        run(
          () => api.deleteColumn(columnId, moveTicketsTo),
          (d) => updates.removeColumn(d, columnId, moveTicketsTo),
        ),
      /** Archives the column's tickets: they go to the archived lane until they move to another column. */
      archiveColumnTickets: async (columnId: string) => {
        const archived = await run(
          () => api.archiveColumnTickets(columnId),
          (d) => updates.archiveColumn(d, columnId),
        )
        if (archived) toast.success(`Archived ${plural(archived.length, 'ticket')}`)
      },
      /** Unassigns the column's idle tickets and moves them to another column. */
      releaseIdleTickets: async (columnId: string, moveTo: string) => {
        const released = await run(() => api.releaseIdleTickets(columnId, moveTo))
        await queryClient.invalidateQueries({ queryKey: queryKeys.idleTickets(columnId) })
        if (released) toast.success(`Moved ${plural(released.length, 'ticket')}`)
      },
      /** Asks the agents to fix the merge conflicts of the review column's pull requests, and wakes them up. */
      fixConflicts: async () => {
        const result = await run(() => api.fixConflicts(boardId))
        if (result) {
          const count = result.tickets.length
          toast.success(`Asked the agent to fix the conflicts of ${plural(count, 'ticket')}`)
        }
      },

      createTag: (input: CreateTagInput) => run(() => api.createTag(boardId, input), undefined, updates.addTag),
      updateTag: (tagId: string, patch: updates.TagPatch) =>
        run(
          () => api.updateTag(tagId, patch),
          (d) => updates.patchTag(d, tagId, patch),
        ),
      deleteTag: (tagId: string) =>
        run(
          () => api.deleteTag(tagId),
          (d) => updates.removeTag(d, tagId),
        ),

      createEpic: (input: CreateEpicInput) => run(() => api.createEpic(boardId, input), undefined, updates.addEpic),
      updateEpic: (epicId: string, patch: updates.EpicPatch) =>
        run(
          () => api.updateEpic(epicId, patch),
          (d) => updates.patchEpic(d, epicId, patch),
        ),
      deleteEpic: (epicId: string) =>
        run(
          () => api.deleteEpic(epicId),
          (d) => updates.removeEpic(d, epicId),
        ),

      createTicket: (input: CreateTicketInput) =>
        run(() => api.createTicket(boardId, input), undefined, updates.addTicket),
      updateTicket: (ticketId: string, patch: updates.TicketPatch) => {
        const { tagIds, epicId, ...fields } = patch
        return run(
          () => api.updateTicket(ticketId, { ...fields, tags: tagIds, epic: epicId }),
          (d) => updates.patchTicket(d, ticketId, patch),
        )
      },
      /**
       * Saves the description only if the ticket is still at `ifVersion`, so it can't overwrite changes made meanwhile
       * (such as checklist steps an agent ticks). On a version conflict it returns the ticket's version and description
       * as they are now instead.
       */
      saveDescription: async (
        ticketId: string,
        description: string,
        ifVersion: number,
      ): Promise<{ ticket: Ticket } | { conflict: Pick<Ticket, 'version' | 'description'> } | undefined> => {
        let conflict: Pick<Ticket, 'version' | 'description'> | undefined
        const ticket = await run(
          () => api.updateTicket(ticketId, { description, ifVersion }),
          (d) => updates.patchTicket(d, ticketId, { description }),
          updates.addTicket,
          (error) => {
            if (!(error instanceof ApiError) || error.code !== 'version_conflict') return false
            conflict = error.details as Pick<Ticket, 'version' | 'description'> | undefined
            return !!conflict
          },
        )
        if (conflict) return { conflict }
        return ticket && { ticket }
      },
      /**
       * `force` skips the done column's merged pull request requirement. Offers to undo the move, since drags misfire
       * easily on touch screens.
       */
      moveTicket: async (ticketId: string, columnId: string, position?: number, force?: boolean) => {
        const detail = queryClient.getQueryData<BoardDetail>(boardKey)
        const from = detail && updates.placementOf(detail, ticketId)
        const wasArchived = !!detail?.tickets.find(({ id }) => id === ticketId)?.archived
        const move = (to: string, at?: number, forced?: boolean) =>
          run(
            () => api.moveTicket(ticketId, { column: to, position: at, force: forced }),
            (d) => updates.moveTicket(d, ticketId, to, at),
          )
        // It was there before, so it may go back even if that is the done column. Moving it unarchived it.
        const moveBack = ({ columnId: to, position: at }: NonNullable<typeof from>) =>
          run(
            async () => {
              await api.moveTicket(ticketId, { column: to, position: at, force: true })
              if (wasArchived) await api.bulkTickets(boardId, { tickets: [ticketId], archived: true })
            },
            (d) => {
              const back = updates.moveTicket(d, ticketId, to, at)
              return wasArchived ? updates.setArchived(back, [ticketId], true) : back
            },
          )
        const ticket = await move(columnId, position, force)
        if (ticket && from) {
          const column = detail.columns.find((candidate) => candidate.id === columnId)
          toast(`Moved ${ticketRef(ticket.number)}${column ? ` to ${column.name}` : ''}`, {
            action: { label: 'Undo', onClick: () => void moveBack(from) },
          })
        }
        return ticket
      },
      /**
       * Archives or unarchives tickets, which stay in their column, and offers to undo it. `position` is where in its
       * column a single ticket goes.
       */
      setArchived: async (ticketIds: string[], archived: boolean, position?: number) => {
        const detail = queryClient.getQueryData<BoardDetail>(boardKey)
        // Only those that change, so undoing it leaves the others as they were.
        const tickets = detail?.tickets.filter((t) => ticketIds.includes(t.id) && t.archived !== archived) ?? []
        if (!detail || !tickets.length) return
        const [first] = tickets
        const ids = tickets.map(({ id }) => id)
        const set = (to: boolean, at?: number) =>
          run(
            async () => {
              const result = await api.bulkTickets(boardId, { tickets: ids, archived: to })
              if (at !== undefined) await api.moveTicket(first.id, { column: first.columnId, position: at })
              return result
            },
            (d) => {
              const next = updates.setArchived(d, ids, to)
              return at === undefined ? next : updates.moveTicket(next, first.id, first.columnId, at)
            },
          )
        const from = position === undefined ? undefined : updates.placementOf(detail, first.id)?.position
        if (!(await set(archived, position))) return
        const what = tickets.length === 1 ? ticketRef(first.number) : plural(tickets.length, 'ticket')
        toast(`${archived ? 'Archived' : 'Unarchived'} ${what}`, {
          action: { label: 'Undo', onClick: () => void set(!archived, from) },
        })
      },
      linkPullRequest: (ticketId: string, url: string | null) =>
        run(
          () => api.updateTicket(ticketId, { pullRequest: url }),
          (d) => updates.linkPullRequest(d, ticketId, url),
          updates.addTicket,
        ),
      /** Approves the plan the ticket's agent waits on, so it goes on to work the ticket. */
      approvePlan: async (ticketId: string) => {
        const ticket = await run(() => api.approvePlan(ticketId), undefined, updates.addTicket)
        await queryClient.invalidateQueries({ queryKey: queryKeys.activity(ticketId) })
        if (ticket) toast.success('Plan approved; the agent will carry on')
        return ticket
      },
      /** Sends a repeating ticket back to be worked again now, rather than when its time comes. */
      repeatTicket: async (ticketId: string) => {
        const ticket = await run(() => api.repeatTicket(ticketId), undefined, updates.addTicket)
        await queryClient.invalidateQueries({ queryKey: queryKeys.activity(ticketId) })
        if (ticket) toast.success(`Sent ${ticketRef(ticket.number)} back to run again`)
        return ticket
      },
      /**
       * Asks the agent run working the ticket to stop. Its loop stops it at its next check of the ticket (within half a
       * minute), keeping what it has done, and resumes it where it left off once there is new feedback, such as a
       * comment telling it what to do instead.
       */
      stopRun: async (ticketId: string) => {
        const ticket = await requestStop(ticketId)
        if (ticket)
          toast.success(`Stopping the run on ${ticketRef(ticket.number)}; comment to tell the agent what to do`)
        return ticket
      },
      /** Posts the comment, then stops the agent's run, so it carries on with the comment as its new instructions. */
      commentAndStopRun: async (ticketId: string, body: string, pullRequest = false) => {
        const comment = await addComment(ticketId, body, pullRequest)
        const ticket = comment && (await requestStop(ticketId))
        if (ticket)
          toast.success(`Stopping the run on ${ticketRef(ticket.number)}; the agent carries on with your comment`)
        return comment
      },
      syncPullRequest: (ticketId: string) => run(() => api.syncPullRequest(ticketId), undefined, updates.addTicket),
      /** Merges the ticket's pull request, which moves the ticket to the done column. */
      mergeTicket: async (ticketId: string, method: MergeMethod) => {
        const ticket = await run(() => api.mergeTicket(ticketId, method), undefined, updates.addTicket)
        if (ticket?.pullRequest) toast.success(`Merged ${ticket.pullRequest.repo}#${ticket.pullRequest.number}`)
        return ticket
      },
      /** Hides the ticket at once but only deletes it when the undo toast closes. */
      deleteTicket: (ticketId: string) => {
        const ticket = queryClient.getQueryData<BoardDetail>(boardKey)?.tickets.find(({ id }) => id === ticketId)
        pendingDeletes.schedule(ticketId, () => void run(() => api.deleteTicket(ticketId)))
        void queryClient.cancelQueries({ queryKey: boardKey })
        update((d) => updates.removeTicket(d, ticketId))
        const undo = () => {
          if (!pendingDeletes.cancel(ticketId)) return void toast.error('The ticket was already deleted')
          if (ticket) update((d) => updates.addTicket(d, ticket))
          void queryClient.invalidateQueries({ queryKey: boardKey })
        }
        toast(`Deleted ${ticket ? ticketRef(ticket.number) : 'the ticket'}`, {
          duration: UNDO_DELAY,
          action: { label: 'Undo', onClick: undo },
          onDismiss: () => pendingDeletes.commit(ticketId),
          onAutoClose: () => pendingDeletes.commit(ticketId),
        })
      },
      /** Changes several tickets at once, all or nothing. `force` skips the done column's pull request requirement. */
      bulkUpdateTickets: async (ticketIds: string[], change: updates.BulkChange, force?: boolean) => {
        const result = await run(
          () =>
            api.bulkTickets(boardId, {
              tickets: ticketIds,
              moveTo: change.moveTo,
              force,
              priority: change.priority,
              addTags: change.addTagIds,
              removeTags: change.removeTagIds,
              epic: change.epicId,
              agentModel: change.agentModel,
              agentEffort: change.agentEffort,
            }),
          (d) => updates.bulkChangeTickets(d, ticketIds, change),
        )
        if (result) toast.success(`Updated ${plural(result.tickets.length, 'ticket')}`)
      },
      /**
       * Hides the tickets at once but only deletes them, in one request, when the undo toast closes. Each ticket waits
       * in `pendingDeletes`; whichever is sent first sends the others with it.
       */
      bulkDeleteTickets: (ticketIds: string[]) => {
        const deleted = queryClient
          .getQueryData<BoardDetail>(boardKey)
          ?.tickets.filter(({ id }) => ticketIds.includes(id))
        const send = (first: string) => {
          const ids = [first, ...ticketIds.filter((id) => id !== first && pendingDeletes.cancel(id))]
          void run(() => api.bulkTickets(boardId, { tickets: ids, delete: true }))
        }
        for (const ticketId of ticketIds) pendingDeletes.schedule(ticketId, () => send(ticketId))
        void queryClient.cancelQueries({ queryKey: boardKey })
        update((d) => ticketIds.reduce(updates.removeTicket, d))
        const undo = () => {
          if (!ticketIds.every((ticketId) => pendingDeletes.cancel(ticketId))) {
            return void toast.error('The tickets were already deleted')
          }
          if (deleted) update((d) => deleted.reduce(updates.addTicket, d))
          void queryClient.invalidateQueries({ queryKey: boardKey })
        }
        const commit = () => ticketIds.some((ticketId) => pendingDeletes.commit(ticketId))
        toast(`Deleted ${plural(ticketIds.length, 'ticket')}`, {
          duration: UNDO_DELAY,
          action: { label: 'Undo', onClick: undo },
          onDismiss: commit,
          onAutoClose: commit,
        })
      },
      addComment,
      /**
       * Uploads files one by one; failures are reported per file without stopping the rest. Returns the files that
       * failed.
       */
      uploadAttachments: async (ticketId: string, files: File[]) => {
        const failed: File[] = []
        for (const file of files) {
          if (!(await run(() => api.uploadAttachment(ticketId, file)))) failed.push(file)
        }
        await refreshTicketFeeds(ticketId)
        return failed
      },
      deleteAttachment: async (ticketId: string, attachmentId: string) => {
        await run(() => api.deleteAttachment(attachmentId))
        await refreshTicketFeeds(ticketId)
      },
    }
  }, [queryClient, boardId])
}
