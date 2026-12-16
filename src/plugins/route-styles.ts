import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { AstroIntegration } from 'astro'

// Match the final hashed files, not a particular post, slug or bundle name.
function commonStyles(pages: string[][]) {
  return (pages[0] ?? []).filter((path) => pages.every((links) => links.includes(path)))
}

export const routeStyles: AstroIntegration = {
  name: 'route-styles',
  hooks: {
    'astro:build:done': ({ dir, pages }) => {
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
      for (const { html, file, css } of entries) {
        let hints = ''
        for (const [name, files] of Object.entries(groups)) {
          const missing = files.filter((file) => !css.includes(file))
          if (missing.length) hints += `<meta name="rd-css-${name}" content="${missing.join(' ')}">`
        }
        if (hints) writeFileSync(file, html.replace('</head>', hints + '</head>'))
      }
    }
  }
}
