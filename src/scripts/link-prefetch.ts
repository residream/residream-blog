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
  const touchOnly = matchMedia('(pointer: coarse) and (any-hover: none)').matches
  const desktop =
    HTMLScriptElement.supports?.('speculationrules') &&
    matchMedia('(hover: hover) and (pointer: fine)').matches
  if ((!touchOnly && !desktop) || !canPrefetch()) return

  const prepared = new WeakSet<HTMLAnchorElement>()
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
      prepared.add(link)
      // A tap can synthesize a hover after navigation has already started.
      if (touchOnly) link.dataset.astroPrefetch = 'false'
      else link.removeAttribute('data-astro-prefetch')
    }
  }
  prepare()
  document.addEventListener('rd:language-change', prepare)

  // Keyboard focus has no hover. Do not fetch every link while tabbing.
  function focus({ target }: FocusEvent) {
    if (
      !(target instanceof HTMLAnchorElement) ||
      !prepared.has(target) ||
      !target.matches(':focus-visible')
    )
      return
    if (touchOnly) {
      // Restore Astro's keyboard prefetch before focusin reaches its listener.
      target.dataset.astroPrefetch = 'hover'
      target.addEventListener(
        'blur',
        () => {
          target.dataset.astroPrefetch = 'false'
        },
        { once: true }
      )
      return
    }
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
  }
  document.addEventListener('focusin', focus, { capture: touchOnly })
}
setup()
