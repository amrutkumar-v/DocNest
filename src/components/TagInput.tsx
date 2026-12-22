import { X } from 'lucide-react'
import { useId, useState, type ComponentProps } from 'react'

import { useVaultStats } from '@/hooks/useVault'
import { cn } from '@/lib/utils'

type TagInputProps = Pick<ComponentProps<'input'>, 'id' | 'aria-describedby' | 'aria-invalid'> & {
  value: string[]
  onChange: (tags: string[]) => void
  className?: string
}

/** Tags as removable chips. Enter or a comma adds one; Backspace removes the last. */
export function TagInput({ value, onChange, className, ...input }: TagInputProps) {
  const [draft, setDraft] = useState('')
  const listId = useId()
  const { data: stats } = useVaultStats()

  function add(text: string) {
    const tags = text.split(',').map((tag) => tag.trim().toLowerCase().slice(0, 40)).filter(Boolean)
    if (tags.length) onChange([...new Set([...value, ...tags])].slice(0, 20))
    setDraft('')
  }

  return (
    <div
      className={cn(
        'flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-control border border-border bg-surface px-2 py-1.5 shadow-xs',
        'focus-within:border-brand focus-within:ring-[3px] focus-within:ring-brand/15',
        className,
      )}
    >
      {value.map((tag) => (
        <span key={tag} className="inline-flex items-center gap-0.5 rounded-full bg-surface-muted py-0.5 pr-0.5 pl-2.5 text-xs font-medium">
          {tag}
          <button
            type="button"
            onClick={() => onChange(value.filter((other) => other !== tag))}
            className="inline-flex size-6 items-center justify-center rounded-full text-subtle-foreground hover:bg-surface-sunken hover:text-foreground"
          >
            <X aria-hidden="true" className="size-3" />
            <span className="sr-only">Remove tag {tag}</span>
          </button>
        </span>
      ))}
      <input
        {...input}
        value={draft}
        list={listId}
        placeholder={value.length ? '' : 'e.g. renewal, 2026'}
        onChange={(event) => (event.target.value.includes(',') ? add(event.target.value) : setDraft(event.target.value))}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            add(draft)
          } else if (event.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1))
          }
        }}
        onBlur={() => add(draft)}
        className="h-7 min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-subtle-foreground"
      />
      <datalist id={listId}>
        {(stats?.tags ?? []).filter(({ tag }) => !value.includes(tag)).map(({ tag }) => <option key={tag} value={tag} />)}
      </datalist>
    </div>
  )
}
