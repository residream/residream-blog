// This module runs before Astro binds its hover handlers. Keep tap, viewport,
// downloads and the dedicated language switch on their existing paths.
export function canPrefetch(mode: 'intent' | 'idle' | 'early' = 'intent') {
  const connection = (
    navigator as Navigator & {
      connection?: { saveData: boolean; effectiveType: string; downlink?: number }
    }
  ).connection
  if (!navigator.onLine || connection?.saveData || /2g/.test(connection?.effectiveType ?? ''))
    return false
  if (mode === 'intent') return true
  if (connection?.effectiveType && connection.effectiveType !== '4g') return false
  // Only overlap the current page or a direct click on faster connections.
  return mode === 'idle' || (connection?.downlink ?? 0) >= 8
}

export function publicLink(target: EventTarget | null) {
  const link = target instanceof Element ? target.closest('a') : null
  if (
    !(link instanceof HTMLAnchorElement) ||
    link.origin !== location.origin ||
    link.matches('[download], [target], [data-language-switch], [href*="#"], [href*="?"]')
  )
    return null
  return link
}

function setup() {
  if (
    !HTMLScriptElement.supports?.('speculationrules') ||
    !matchMedia('(hover: hover) and (pointer: fine)').matches ||
    !canPrefetch()
  )
    return

  const native = new WeakSet<HTMLAnchorElement>()
  const prepare = () => {
    for (const node of document.querySelectorAll(
      'a[data-astro-prefetch=""], a[data-astro-prefetch="hover"]'
    )) {
      const link = publicLink(node)
      if (
        !link ||
        !/^\/(?:en(?:\/|$))?(?:(?:blog|tags|archives|about|links|projects)(?:\/[\w-]+)*)?$/.test(
          link.pathname
        )
      )
        continue
      native.add(link)
      link.removeAttribute('data-astro-prefetch')
    }
  }
  prepare()
  document.addEventListener('rd:language-change', prepare)

  // Keyboard focus has no hover. Do not fetch every link while tabbing.
  document.addEventListener('focusin', ({ target }) => {
    if (
      !(target instanceof HTMLAnchorElement) ||
      !native.has(target) ||
      !target.matches(':focus-visible')
    )
      return
    const hint = document.createElement('script')
    const timer = window.setTimeout(() => {
      if (!canPrefetch() || !publicLink(target)) return
      hint.type = 'speculationrules'
      hint.textContent = JSON.stringify({ prefetch: [{ source: 'list', urls: [target.pathname] }] })
      document.head.append(hint)
    }, 80)
    target.addEventListener(
      'blur',
      () => {
        clearTimeout(timer)
        hint.remove()
      },
      { once: true }
    )
  })
}
setup()
