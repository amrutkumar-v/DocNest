import { Plus } from 'lucide-react'

import { Button, type ButtonProps } from '@/components/ui/button'
import { useUploads } from '@/context/upload-context'

type AddDocumentButtonProps = Omit<ButtonProps, 'onClick' | 'children'> & {
  label?: string
  folderId?: string | null
}

/** The single call to action for adding documents. Opens the shared dialog. */
export function AddDocumentButton({ label = 'Add documents', folderId, ...props }: AddDocumentButtonProps) {
  const { openUpload } = useUploads()

  return (
    <Button variant="primary" onClick={() => openUpload({ folderId })} {...props}>
      <Plus aria-hidden="true" />
      {/* Icon-only buttons keep the label for assistive tech only. */}
      {props.size === 'icon' ? <span className="sr-only">{label}</span> : label}
    </Button>
  )
}
