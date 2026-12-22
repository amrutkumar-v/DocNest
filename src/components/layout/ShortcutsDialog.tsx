import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const GROUPS: [string, [string, string][]][] = [
  ['Anywhere', [['Ctrl/⌘ K', 'Search everything'], ['U', 'Add documents'], ['?', 'Show this list']]],
  ['Go to', [['G then H', 'Dashboard'], ['G then D', 'Documents'], ['G then R', 'Reminders'], ['G then S', 'Settings']]],
  ['Documents', [['/', 'Search the list'], ['V', 'Switch grid and list']]],
]

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription className="sr-only">Keys that work throughout DocNest</DialogDescription>
        </DialogHeader>
        {GROUPS.map(([group, keys]) => (
          <section key={group}>
            <h3 className="text-xs font-semibold text-subtle-foreground">{group}</h3>
            <dl className="mt-1 divide-y divide-border">
              {keys.map(([key, label]) => (
                <div key={key} className="flex items-center justify-between py-2 text-sm">
                  <dt>{label}</dt>
                  <dd><kbd className="rounded border border-border bg-surface-muted px-1.5 py-0.5 font-sans text-xs">{key}</kbd></dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  )
}
