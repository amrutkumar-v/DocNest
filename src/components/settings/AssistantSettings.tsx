import { KeyRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { SettingsRow } from '@/components/SettingsRow'
import { SettingsSection } from '@/components/SettingsSection'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { CopyField } from '@/components/vault/ShareDialog'
import { useAction, useTokens } from '@/hooks/useVault'
import { setDeviceSettings, useDeviceSettings } from '@/lib/device-settings'
import { SettingsSectionIcons } from '@/lib/icons'
import { listLocalModels } from '@/lib/reading/local-model'
import { supabaseUrl } from '@/lib/supabase'
import { formatDate, formatDateTime } from '@/lib/utils'
import { createToken, revokeToken, TOKEN_SCOPES } from '@/lib/vault'

/** On-device reading, and the optional model on the user's own computer. */
export function ReadingSettings() {
  const { autoRead, localModel, localModelName } = useDeviceSettings()
  const [models, setModels] = useState<string[]>([])
  const [problem, setProblem] = useState(false)
  const [busy, setBusy] = useState(false)

  async function toggle(on: boolean) {
    setProblem(false)
    if (!on) return setDeviceSettings({ localModel: false })
    setBusy(true)
    try {
      const found = await listLocalModels()
      setModels(found)
      if (!found.length) return setProblem(true)
      setDeviceSettings({ localModel: true, localModelName: found.includes(localModelName) ? localModelName : found[0] })
    } catch {
      setProblem(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsSection icon={SettingsSectionIcons.reading} title="Reading and answers" description="Documents are read on this device. DocNest never sends them to an AI service.">
      <SettingsRow label="Read new documents automatically" description="Makes contents searchable and suggests titles, tags and dates. Scans are read in English." control={<Switch label="Read new documents automatically" checked={autoRead} onCheckedChange={(checked) => setDeviceSettings({ autoRead: checked })} />} />
      <SettingsRow
        label="Local model for answers" description="Optional. Uses Ollama running on this computer to phrase answers. Quotes from the document are always shown with it."
        control={(
          <div className="flex w-full flex-col items-end gap-2">
            <Switch label="Local model for answers" checked={localModel} disabled={busy} onCheckedChange={(on) => void toggle(on)} />
            {localModel ? (
              <Select aria-label="Model" className="w-full" value={localModelName} onChange={(event) => setDeviceSettings({ localModelName: event.target.value })}>
                {[...new Set([localModelName, ...models])].map((name) => <option key={name}>{name}</option>)}
              </Select>
            ) : null}
          </div>
        )}
      />
      {problem ? (
        <div className="px-5 py-4">
          <InlineAlert tone="warning">No local model answered. Start Ollama on this computer, allow this site with <code className="font-mono text-xs">OLLAMA_ORIGINS={window.location.origin}</code> and try again. Everything else works without it.</InlineAlert>
        </div>
      ) : null}
    </SettingsSection>
  )
}

function TokenDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('JARVIS')
  const [scopes, setScopes] = useState<string[]>(['documents:read', 'reminders:read'])
  const [days, setDays] = useState(90)
  const [token, setToken] = useState<string | null>(null)
  const { run, busy } = useAction(createToken, { error: 'The access token could not be created.', onSuccess: setToken })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{token ? 'Copy your access token' : 'New assistant access'}</DialogTitle>
          <DialogDescription>{token ? 'It is shown once and not stored. Keep it like a password.' : 'Give the assistant only what it needs. It can never delete, share or download documents.'}</DialogDescription>
        </DialogHeader>
        {token ? (
          <>
            <CopyField label="Access token" value={token} />
            <CopyField label="API address" value={`${supabaseUrl}/functions/v1/jarvis-api/v1`} />
            <DialogFooter><DialogClose asChild><Button variant="primary">Done</Button></DialogClose></DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              void run(name.trim(), scopes, new Date(Date.now() + days * 86_400_000).toISOString())
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">{(control) => <Input {...control} required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />}</Field>
              <Field label="Works for">
                {(control) => <Select {...control} value={days} onChange={(event) => setDays(Number(event.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>1 year</option></Select>}
              </Field>
            </div>
            <fieldset>
              <legend className="text-sm font-medium">Allowed to</legend>
              <div className="mt-2 space-y-1">
                {TOKEN_SCOPES.map((scope) => (
                  <label key={scope.id} className="flex cursor-pointer items-start gap-3 rounded-control px-2 py-1.5 hover:bg-surface-muted">
                    <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={scopes.includes(scope.id)} onChange={(event) => setScopes(event.target.checked ? [...scopes, scope.id] : scopes.filter((id) => id !== scope.id))} />
                    <span><span className="block text-sm font-medium">{scope.label}</span><span className="block text-xs text-muted-foreground">{scope.hint}</span></span>
                  </label>
                ))}
              </div>
            </fieldset>
            <DialogFooter><DialogClose asChild><Button>Cancel</Button></DialogClose><Button type="submit" variant="primary" disabled={busy || !scopes.length || !name.trim()}>Create token</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Access for a personal assistant, limited and revocable. */
export function AssistantSettings() {
  const { data: tokens = [] } = useTokens()
  const [creating, setCreating] = useState(false)
  const { run: revoke, busy } = useAction(revokeToken, { success: 'Access revoked', error: 'Access could not be revoked. It still works; try again.' })
  return (
    <SettingsSection icon={SettingsSectionIcons.assistant} title="Assistant access" description="Lets an assistant such as JARVIS work with your vault, within limits you choose.">
      <SettingsRow label="Access tokens" description="Each one has its own permissions and end date." control={<Button onClick={() => setCreating(true)}><KeyRound aria-hidden="true" />New token</Button>} />
      {tokens.length ? (
        <ul aria-label="Access tokens" className="divide-y divide-border">
          {tokens.map((token) => {
            const expired = new Date(token.expires_at) <= new Date()
            const active = !token.revoked_at && !expired
            return (
              <li key={token.id} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-medium"><span className="truncate">{token.name}</span><Badge tone={active ? 'success' : 'neutral'}>{active ? 'Active' : token.revoked_at ? 'Revoked' : 'Expired'}</Badge></p>
                  <p className="mt-0.5 text-xs text-muted-foreground"><code className="font-mono">{token.token_prefix}…</code> · {token.scopes.map((id) => TOKEN_SCOPES.find((scope) => scope.id === id)?.label ?? id).join(', ')}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{token.last_used_at ? `Last used ${formatDateTime(token.last_used_at)}` : 'Never used'} · Ends {formatDate(token.expires_at)}</p>
                </div>
                {active ? <Button variant="danger-ghost" size="sm" disabled={busy} onClick={() => void revoke(token.id)}>Revoke<span className="sr-only"> {token.name}</span></Button> : null}
              </li>
            )
          })}
        </ul>
      ) : null}
      {creating ? <TokenDialog onClose={() => setCreating(false)} /> : null}
    </SettingsSection>
  )
}
