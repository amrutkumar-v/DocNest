import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useRef } from 'react'

import { useToast } from '@/hooks/useToast'
import { describeError } from '@/lib/db'
import { getNotificationPreferences } from '@/lib/notifications'
import * as vault from '@/lib/vault'

/** Everything that can change when a document, folder or reminder does. */
const VAULT_KEYS = ['documents', 'document', 'stats', 'usage', 'folders', 'versions', 'contents', 'similar', 'activity', 'shares', 'reminders', 'notifications', 'tokens', 'sessions']

/** Marks vault data as stale. Only what is on screen is fetched again. */
export const refreshVault = (client: QueryClient) =>
  client.invalidateQueries({ predicate: (query) => VAULT_KEYS.includes(String(query.queryKey[0])) })

type ActionOptions<A extends unknown[], R> = {
  success?: string | ((result: R, ...args: A) => { title: string; description?: string; action?: { label: string; onClick: () => void } } | null)
  error?: string
  onSuccess?: (result: R, ...args: A) => void
}

/**
 * Runs a change: blocks a second click while the first is under way, refreshes
 * the vault, and reports the outcome.
 */
export function useAction<A extends unknown[], R>(action: (...args: A) => Promise<R>, options: ActionOptions<A, R> = {}) {
  const client = useQueryClient()
  const { notify } = useToast()
  const running = useRef(false)
  const { mutateAsync, isPending } = useMutation({ mutationFn: (args: A) => action(...args) })
  const latest = useRef(options)
  latest.current = options

  const run = useCallback(
    async (...args: A): Promise<boolean> => {
      if (running.current) return false
      running.current = true
      try {
        const result = await mutateAsync(args)
        void refreshVault(client)
        const { success, onSuccess } = latest.current
        const message = typeof success === 'function' ? success(result, ...args) : success ? { title: success } : null
        if (message) notify({ tone: 'success', ...message })
        onSuccess?.(result, ...args)
        return true
      } catch (cause) {
        notify({ tone: 'error', title: describeError(cause, latest.current.error) })
        return false
      } finally {
        running.current = false
      }
    },
    [client, mutateAsync, notify],
  )
  return { run, busy: isPending }
}

export const useVaultStats = () => useQuery({ queryKey: ['stats'], queryFn: vault.getVaultStats })
export const useStorageUsage = () => useQuery({ queryKey: ['usage'], queryFn: vault.getStorageUsage })
export const useFolders = () => useQuery({ queryKey: ['folders'], queryFn: vault.listFolders, staleTime: 60_000 })

export function useDocumentSearch(filters: vault.DocumentFilters) {
  return useInfiniteQuery({
    queryKey: ['documents', filters],
    queryFn: ({ pageParam }) => vault.searchDocuments(filters, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.length, 0)
      return last.length && loaded < last[0].total_count ? loaded : undefined
    },
    placeholderData: keepPreviousData,
  })
}

/** A short list, e.g. recent documents on the dashboard. */
export function useDocumentList(filters: vault.DocumentFilters, limit: number, enabled = true) {
  return useQuery({ queryKey: ['documents', 'list', filters, limit], queryFn: () => vault.searchDocuments(filters, 0, limit), enabled, placeholderData: keepPreviousData })
}

export const useDocument = (id: string) => useQuery({ queryKey: ['document', id], queryFn: () => vault.getDocument(id) })
export const useVersions = (id: string) => useQuery({ queryKey: ['versions', id], queryFn: () => vault.listVersions(id) })
export const useContents = (id: string) => useQuery({ queryKey: ['contents', id], queryFn: () => vault.getContents(id) })
export const useSimilar = (id: string) => useQuery({ queryKey: ['similar', id], queryFn: () => vault.findSimilar(id) })
export const useShares = (documentId?: string) => useQuery({ queryKey: ['shares', documentId ?? 'all'], queryFn: () => vault.listShares(documentId) })
export const useReminders = (options: Parameters<typeof vault.listReminders>[0] = {}) =>
  useQuery({ queryKey: ['reminders', options], queryFn: () => vault.listReminders(options) })
export const useNotifications = () =>
  useQuery({ queryKey: ['notifications'], queryFn: vault.listNotifications, refetchInterval: 5 * 60_000 })
export const useTokens = () => useQuery({ queryKey: ['tokens'], queryFn: vault.listTokens })
export const useSessions = () => useQuery({ queryKey: ['sessions'], queryFn: vault.listSessions })
export const usePreferences = () => useQuery({ queryKey: ['preferences'], queryFn: getNotificationPreferences })

export function useActivity(documentId?: string) {
  const limit = 40
  return useInfiniteQuery({
    queryKey: ['activity', documentId ?? 'all'],
    queryFn: ({ pageParam }) => vault.listActivity({ documentId, before: pageParam, limit }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.length === limit ? last[last.length - 1].id : undefined),
  })
}

/** File contents, kept in memory briefly and never written to disk. */
export function useFile(path: string | undefined) {
  return useQuery({
    queryKey: ['file', path], queryFn: () => vault.downloadFile(path!), enabled: Boolean(path),
    staleTime: Infinity, gcTime: 60_000, retry: 1,
  })
}
