import { canPrefetch } from './link-prefetch'

// Prepare just the first or next existing list. No scripts, images or article pages.
function nextList() {
  const match = /^((?:\/en)?)(?:\/?|\/blog(?:\/(\d+))?)$/.exec(location.pathname)
  if (!match) return
  const page = location.pathname.includes('/blog') ? Number(match[2] || 1) + 1 : 1
  const path = match[1] + '/blog' + (page === 1 ? '' : '/' + page)
  const link = document.querySelector<HTMLAnchorElement>('a[href="' + path + '"]')
  if (!link || link.origin !== location.origin || link.hasAttribute('data-astro-prefetch')) return
  if (document.hidden || !canPrefetch('idle')) return

  const rules = document.createElement('script')
  rules.type = 'speculationrules'
  rules.textContent = JSON.stringify({ prefetch: [{ source: 'list', urls: [path] }] })
  document.head.append(rules)
}

if (
  HTMLScriptElement.supports?.('speculationrules') &&
  'requestIdleCallback' in window &&
  matchMedia('(hover: hover) and (pointer: fine)').matches
) {
  const schedule = () => window.requestIdleCallback(nextList)
  // On the home page the header can be usable well before load. Keep lists behind their covers.
  if (/^\/(?:en\/?)?$/.test(location.pathname) && canPrefetch('early')) schedule()
  else window.addEventListener('load', schedule, { once: true })
}
