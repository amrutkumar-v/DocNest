import { Link } from 'react-router-dom'

import { CategoryCard } from '@/components/CategoryCard'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useVaultStats } from '@/hooks/useVault'
import { DOCUMENT_CATEGORIES } from '@/lib/constants'
import { CATEGORY_ICONS } from '@/lib/icons'

/** Categories and tags with the number of documents in each. */
export default function Categories() {
  usePageTitle('Categories')
  const { data: stats } = useVaultStats()

  return (
    <div className="space-y-6 lg:space-y-8">
      <PageHeader title="Categories" description="Every document belongs to one category. Tags and folders let you organise further, your own way." />

      <section aria-label="Document categories" className="grid gap-3 sm:grid-cols-2 lg:gap-4 xl:grid-cols-3">
        {DOCUMENT_CATEGORIES.map((category) => (
          <Link key={category.id} to={`/documents?category=${category.label}`} className="rounded-panel">
            <CategoryCard icon={CATEGORY_ICONS[category.icon]} label={category.label} blurb={category.blurb} count={stats?.by_category[category.label] ?? 0} className="h-full" />
          </Link>
        ))}
      </section>

      <section aria-labelledby="tags-heading">
        <h2 id="tags-heading" className="mb-3 text-[0.9375rem] font-semibold tracking-tight">Tags</h2>
        <Card className="p-4">
          {stats?.tags.length ? (
            <ul className="flex flex-wrap gap-2">
              {stats.tags.map(({ tag, count }) => (
                <li key={tag}>
                  <Link to={`/documents?tag=${encodeURIComponent(tag)}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border px-3 text-[0.8125rem] font-medium hover:border-border-strong hover:bg-surface-hover">
                    {tag}<span className="text-xs text-subtle-foreground tabular-nums">{count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">No tags yet. Add them when you upload or edit a document.</p>}
        </Card>
      </section>
    </div>
  )
}
