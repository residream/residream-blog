import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { AstroIntegration } from 'astro'
import { coverPreviews } from './cover-previews.ts'

// Match the final hashed files, not a particular post, slug or bundle name.
function commonStyles(pages: string[][]) {
  return (pages[0] ?? []).filter((path) => pages.every((links) => links.includes(path)))
}

// Start fonts early and use their old position for the existing stylesheets.
// A separate style preload can keep a failed response across WebKit reloads.
function prioritizeHome(html: string, css: string[]) {
  const head = html.split('</head>', 1)[0]
  const viewport = head.match(/<meta [^>]*name="viewport"[^>]*>/)?.[0]
  const fonts = head
    .match(/<link rel="preload" href="\/_astro\/fonts\/[\w.-]+\.woff2" as="font"[^>]*>/g)
    ?.join('')
  if (!viewport || !fonts || !css.length) return html

  const sheets = css.map((href) => `<link rel="stylesheet" href="${href}">`).join('')
  const from = head.indexOf(fonts)
  const to = head.indexOf(sheets)
  // Leave unfamiliar layouts alone and never reorder styles relative to each other.
  if (
    from <= head.indexOf(viewport) + viewport.length ||
    to < from ||
    /<style\b|<link [^>]*stylesheet/.test(head.slice(from, to))
  )
    return html

  // On narrow screens the avatar competes with the fonts on slow connections.
  const avatar = html.match(
    /<section [^>]*id="content-header"[^>]*>\s*<img [^>]* srcset="([^"]+)" sizes="([\d.]+rem)"[^>]*fetchpriority="high"/
  )
  let hints = fonts
  if (avatar && avatar[1].split(',').every((src) => /^\/_astro\/[\w.-]+ \d+w$/.test(src.trim()))) {
    hints += `<link rel="preload" as="image" media="(min-width: 48rem)" imagesrcset="${avatar[1]}" imagesizes="${avatar[2]}" fetchpriority="high">`
  }
  const updated = head
    .replace(sheets, '')
    .replace(fonts, sheets)
    .replace(viewport, viewport + hints)
  return updated + html.slice(head.length)
}

export const routeStyles: AstroIntegration = {
  name: 'route-styles',
  hooks: {
    'astro:build:done': async ({ dir, pages }) => {
      const preview = coverPreviews(dir)
      const entries = pages.flatMap(({ pathname }) => {
        const path = pathname.replace(/^\/|\/$/g, '')
        if (
          !/^(?:en(?:\/|$))?(?:(?:blog|tags|archives|about|projects|links|search)(?:\/[\w-]+)*)?$/.test(
            path
          )
        )
          return []
        const file = new URL(path ? path + '/index.html' : 'index.html', dir)
        if (!existsSync(file)) return []
        const html = readFileSync(file, 'utf8')
        const head = html.split('</head>', 1)[0]
        const css = Array.from(
          head.matchAll(/<link rel="stylesheet" href="(\/_astro\/[\w.-]+\.css)">/g),
          (m) => m[1]
        )
        return [{ path: '/' + path, file, html, css }]
      })
      const shared = (pattern: RegExp) =>
        commonStyles(entries.filter((page) => pattern.test(page.path)).map((page) => page.css))
      const groups = {
        post: shared(/^\/(?:en\/)?blog\/(?!\d+$)[\w-]+$/),
        page: shared(/^\/(?:en\/)?(?:about|links|projects)$/)
      }
      for (const { path, html, file, css } of entries) {
        let hints = ''
        for (const [name, files] of Object.entries(groups)) {
          const missing = files.filter((file) => !css.includes(file))
          if (missing.length) hints += `<meta name="rd-css-${name}" content="${missing.join(' ')}">`
        }
        let output = path === '/' || path === '/en' ? prioritizeHome(html, css) : html
        if (hints) output = output.replace('</head>', hints + '</head>')
        output = await preview(output)
        if (output !== html) writeFileSync(file, output)
      }
    }
  }
}
