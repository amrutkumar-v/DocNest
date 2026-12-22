import '@testing-library/jest-dom/vitest'

import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// Pages load on demand; on a busy machine that can take over a second.
configure({ asyncUtilTimeout: 5_000 })

afterEach(() => {
  cleanup()
})

// jsdom does not implement `matchMedia`, which Tailwind/Radix helpers probe for
// responsive and theme behaviour. Provide a minimal, deterministic stub.
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}