import { Download, Trash2, Upload } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'

import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { IdentityField } from '@/components/settings/SecuritySettings'
import { SettingsRow } from '@/components/SettingsRow'
import { SettingsSection } from '@/components/SettingsSection'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useUploads } from '@/context/upload-context'
import { useAuth } from '@/hooks/useAuth'
import { useToast } from '@/hooks/useToast'
import { useStorageUsage, useVaultStats } from '@/hooks/useVault'
import { confirmIdentity, deleteAccount, describeAuthError, identityMethod } from '@/lib/auth'
import { describeError } from '@/lib/db'
import { SettingsSectionIcons } from '@/lib/icons'
import { formatBytes, pluralize } from '@/lib/utils'
import { logAccountEvent, saveBlob } from '@/lib/vault'

function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const { user, signOut } = useAuth()
  const method = identityMethod(user)
  const [secret, setSecret] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!user) return
    setBusy(true)
    setError(null)
    try {
      if (method !== 'none') await confirmIdentity(user, secret)
      const outcome = await deleteAccount()
      if (outcome === 'deleted') return await signOut('local')
      setError(outcome === 'reauthenticate' ? 'For your safety, sign out, sign in again, and then delete your account within 10 minutes.' : 'Your account could not be deleted. Nothing was removed from your account settings. Please try again.')
    } catch (cause) {
      setError((cause as { code?: string }).code === 'invalid_credentials' ? 'That password is not correct.' : describeAuthError(cause))
    }
    setBusy(false)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Delete your account?</DialogTitle><DialogDescription>Every document, version, reminder and link is removed for good. This cannot be undone. Download a backup first if you may need anything.</DialogDescription></DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="grid gap-4">
          {error ? <InlineAlert>{error}</InlineAlert> : null}
          {method !== 'none' ? <IdentityField method={method} value={secret} onChange={setSecret} /> : null}
          <Field label="Type DELETE to confirm">{(control) => <Input {...control} autoComplete="off" required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />}</Field>
          <DialogFooter><DialogClose asChild><Button disabled={busy}>Cancel</Button></DialogClose><Button type="submit" variant="danger" disabled={busy || confirmation !== 'DELETE'} aria-busy={busy}>{busy ? 'Deleting…' : 'Delete account'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Storage, backups and leaving. */
export function DataSettings() {
  const { data: usage } = useStorageUsage()
  const { data: stats } = useVaultStats()
  const { queue } = useUploads()
  const { notify } = useToast()
  const picker = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  async function run(action: () => Promise<void>, failure: string) {
    setProgress('Preparing…')
    try {
      await action()
    } catch (cause) {
      const { InvalidBackup } = await import('@/lib/backup')
      notify({ tone: 'error', title: cause instanceof InvalidBackup ? 'This file is not a DocNest backup.' : describeError(cause, failure) })
    } finally {
      setProgress(null)
    }
  }
  const exportAll = () => run(async () => {
    const { exportVault } = await import('@/lib/backup')
    const { blob, missing } = await exportVault((done, total) => setProgress(`${done} of ${total} files`))
    saveBlob(blob, `docnest-backup-${new Date().toISOString().slice(0, 10)}.zip`)
    await logAccountEvent('account.exported').catch(() => {})
    notify(missing.length
      ? { tone: 'error', title: `The backup is incomplete. ${pluralize(missing.length, 'file')} could not be read.`, description: missing.slice(0, 3).join(', ') }
      : { tone: 'success', title: 'Backup downloaded', description: 'It is not encrypted. Store it somewhere safe.' })
  }, 'The backup could not be created.')
  const importAll = (file: File) => run(async () => {
    const { importVault, openBackup } = await import('@/lib/backup')
    if (!queue) return
    const { files, missing } = await importVault(await openBackup(file), (entry, details) => queue.add([entry], details))
    notify({ tone: missing ? 'error' : 'success', title: `Restoring ${pluralize(files, 'document')}`, description: missing ? `${pluralize(missing, 'file')} missing from the backup.` : 'Documents you already have are left alone.' })
  }, 'The backup could not be restored.')

  return (
    <SettingsSection icon={SettingsSectionIcons.data} title="Storage and data" description="Your files, in your hands.">
      <SettingsRow
        label="Storage" description={stats ? `Current files ${formatBytes(stats.bytes_current)}, older versions ${formatBytes(stats.bytes_versions)}, recycle bin ${formatBytes(stats.bytes_trash)}.` : 'Counting…'}
        control={<span className="text-sm font-medium">{usage ? `${formatBytes(usage.used)} of ${formatBytes(usage.quota)}` : ''}</span>}
      />
      <SettingsRow label="Backup" description="Downloads every file and its details as one ZIP." control={<Button disabled={progress !== null} aria-busy={progress !== null} onClick={() => void exportAll()}><Download aria-hidden="true" />{progress ?? 'Download backup'}</Button>} />
      <SettingsRow
        label="Restore" description="Adds the documents of a DocNest backup. Nothing existing is changed."
        control={(
          <>
            <Button disabled={progress !== null} onClick={() => picker.current?.click()}><Upload aria-hidden="true" />Choose backup</Button>
            <input ref={picker} type="file" accept=".zip" aria-label="Backup file" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importAll(file); event.target.value = '' }} />
          </>
        )}
      />
      <SettingsRow label="Delete account" description="Removes your account and everything in it, for good." control={<Button variant="danger-ghost" onClick={() => setDeleting(true)}><Trash2 aria-hidden="true" />Delete account</Button>} />
      {deleting ? <DeleteAccountDialog onClose={() => setDeleting(false)} /> : null}
    </SettingsSection>
  )
}
