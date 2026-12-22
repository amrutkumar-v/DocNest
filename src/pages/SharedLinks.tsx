import { ShareList } from '@/components/document/ShareList'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { usePageTitle } from '@/hooks/usePageTitle'

export default function SharedLinks() {
  usePageTitle('Shared links')
  return (
    <div className="space-y-6">
      <PageHeader title="Shared links" description="Every link you created and who can still use it. Revoking takes effect at once." />
      <Card><ShareList /></Card>
    </div>
  )
}
