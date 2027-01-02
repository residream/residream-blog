import { canPrefetch, publicLink } from './link-prefetch'

function setup() {
  const hints = document.querySelectorAll<HTMLMetaElement>('meta[name^="rd-css-"]')
  const desktop = matchMedia('(hover: hover) and (pointer: fine)').matches
  const home = /^\/(?:en\/?)?$/.test(location.pathname)
  if (
    !hints.length ||
    (!desktop && !home) ||
    !document.createElement('link').relList.supports?.('prefetch')
  )
    return

  const requested = new Set<string>()
  const files = (group: 'page' | 'post') =>
    Array.from(hints)
      .find((hint) => hint.name === 'rd-css-' + group)
      ?.content.split(' ') ?? []

  function prefetchStyle(href: string) {
    if (requested.has(href) || !/^\/_astro\/[\w.-]+\.css$/.test(href)) return
    const style = document.createElement('link')
    style.rel = 'prefetch'
    style.as = 'style'
    style.href = href
    document.head.append(style)
    requested.add(href)
  }

  function warm(link: HTMLAnchorElement, direct = false) {
    const path = link.pathname.replace(/^\/en\//, '/')
    const group = /^\/blog\/(?!\d+$)[\w-]+$/.test(path)
      ? 'post'
      : /^\/(?:about|links|projects)$/.test(path)
        ? 'page'
        : null
    // A small page can arrive before a same-click stylesheet prefetch has been cached.
    if (!group || (direct && group === 'page') || !canPrefetch()) return
    files(group).forEach(prefetchStyle)
  }

  // Wait for the first layout, but don't block Posts on unrelated images.
  if (home && 'requestIdleCallback' in window) {
    const post = files('post')
    const list = document.querySelector('main .post-preview')?.parentElement
    const allowed = () => !document.hidden && canPrefetch(desktop ? 'idle' : 'early')
    if (list && post.length && post.length <= 2 && 'IntersectionObserver' in window && allowed()) {
      const observer = new IntersectionObserver((entries) => {
        if (!entries.at(-1)?.isIntersecting) return
        observer.disconnect()
        window.requestIdleCallback(() => {
          if (allowed()) post.forEach(prefetchStyle)
        })
      })
      observer.observe(list)
    }

    // Keep the existing head start for the header links when Posts are below the fold.
    const common = files('page').filter((href) => post.includes(href))
    if (desktop && common.length === 1 && HTMLScriptElement.supports?.('speculationrules'))
      window.addEventListener(
        'load',
        () =>
          window.requestIdleCallback(() => {
            if (!document.hidden && canPrefetch('early')) prefetchStyle(common[0])
          }),
        { once: true }
      )
  }
  if (!desktop) return

  // Skip passing pointers and touch-generated focus. A direct mouse click need not wait.
  let pending: number | undefined
  function consider(event: PointerEvent | FocusEvent) {
    if ('pointerType' in event && event.pointerType !== 'mouse') return
    const link = publicLink(event.target)
    if (!link || (event.relatedTarget instanceof Node && link.contains(event.relatedTarget))) return
    if (event.type === 'pointerdown') {
      clearTimeout(pending)
      if ((event as PointerEvent).button === 0 && canPrefetch('early')) warm(link, true)
      return
    }
    const state = event.type === 'focusin' ? ':focus-visible' : ':hover'
    if (!link.matches(state)) return
    clearTimeout(pending)
    pending = window.setTimeout(() => {
      if (link.matches(state)) warm(link)
    }, 80)
  }
  document.addEventListener('pointerover', consider, { passive: true })
  document.addEventListener('pointerdown', consider, { passive: true })
  document.addEventListener('focusin', consider)
}
setup()
