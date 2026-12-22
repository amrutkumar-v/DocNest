import type { ReactNode } from 'react'

import { BrandMark } from '@/components/layout/BrandMark'
import { APP_NAME, APP_TAGLINE } from '@/lib/constants'

/** Frame shared by every screen outside the vault. */
export function AuthCard({ title, description, children, footer }: { title: string; description?: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-5 py-10 sm:px-6">
      <main className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center">
          <BrandMark className="size-12" />
          <p className="mt-4 text-2xl font-semibold tracking-tight text-foreground">{APP_NAME}</p>
          <p className="mt-1.5 text-sm text-muted-foreground">{APP_TAGLINE}</p>
        </div>
        <div className="mt-8 rounded-panel border border-border bg-surface p-6 shadow-card">
          <h1 className="text-base font-semibold tracking-tight">{title}</h1>
          {description ? <div className="mt-1.5 text-sm leading-relaxed text-pretty text-muted-foreground">{description}</div> : null}
          {children}
        </div>
        {footer ? <div className="mt-6 text-center text-xs leading-relaxed text-pretty text-subtle-foreground">{footer}</div> : null}
      </main>
    </div>
  )
}
