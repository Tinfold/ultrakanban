import { type QueryKey, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { errorMessage } from '@/lib/api'

/** Sends a request whose answer is the query's new data, with a toast if it fails; `sending` while it is under way. */
export function useSend<T>(queryKey: QueryKey) {
  const queryClient = useQueryClient()
  const [sending, setSending] = useState(false)
  const send = async (request: () => Promise<T>) => {
    setSending(true)
    try {
      queryClient.setQueryData(queryKey, await request())
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSending(false)
    }
  }
  return [sending, send] as const
}
