import { useId, type ReactNode } from 'react'

import { FieldHint, Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

type FieldProps = {
  label: string
  hint?: ReactNode
  error?: string | null
  className?: string
  /** Receives the ids that tie the control to its label and hint. */
  children: (control: { id: string; 'aria-describedby': string | undefined; 'aria-invalid': true | undefined }) => ReactNode
}

/** Label, control, and one line of help or error. */
export function Field({ label, hint, error, className, children }: FieldProps) {
  const id = useId()
  const note = error ?? hint
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children({ id, 'aria-describedby': note ? `${id}-note` : undefined, 'aria-invalid': error ? true : undefined })}
      {note ? (
        <FieldHint id={`${id}-note`} className={error ? 'text-destructive' : undefined}>
          {note}
        </FieldHint>
      ) : null}
    </div>
  )
}
