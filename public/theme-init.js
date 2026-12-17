// Applies the saved theme before first paint (external so the CSP can forbid inline scripts).
(function () {
  try {
    var stored = window.localStorage.getItem('docnest-theme') || 'system'
    var dark =
      stored === 'dark' ||
      (stored === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)

    if (dark) document.documentElement.classList.add('dark')
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  } catch {
    /* Private browsing can block storage; fall back to the light theme. */
  }
})()
