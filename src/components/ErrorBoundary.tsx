import { Component, type ReactNode } from 'react'

import { ErrorState } from '@/components/ErrorState'

type State = { failed: boolean; outdated: boolean }

/** Keeps one broken page from taking the whole app down. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false, outdated: false }

  static getDerivedStateFromError(error: unknown): State {
    // After a deployment, an open tab asks for files that no longer exist.
    const outdated = /dynamically imported module|importing a module script|module script failed/i.test(String((error as Error)?.message))
    return { failed: true, outdated }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <ErrorState
        title={this.state.outdated ? 'A new version of DocNest is ready' : 'This page ran into a problem'}
        description={this.state.outdated ? 'Reload to continue. Your documents are not affected.' : 'Your documents are safe. Reload the page to try again.'}
        onRetry={() => window.location.reload()}
        retryLabel="Reload"
      />
    )
  }
}
