import { ActivityList } from '@/components/document/ActivityList'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { usePageTitle } from '@/hooks/usePageTitle'

export default function Activity() {
  usePageTitle('Activity')
  return (
    <div className="space-y-6">
      <PageHeader title="Activity" description="What happened in your vault: changes, sign-ins, shared links and assistant access." />
      <Card><ActivityList /></Card>
    </div>
  )
}
