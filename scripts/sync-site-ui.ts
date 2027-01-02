import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { SiteConfig } from '../packages/site-ui/render'
import { installClient, installSnapshots } from './install-snapshots'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'packages/site-ui')
const projects = resolve(root, '..')
const sites = [
  {
    folder: 'residream-blog-stats',
    assets: 'packages/server/public/site-ui',
    manifest: 'packages/server/site-ui.json',
    title: 'Visitor analytics',
    name: 'Counterscale',
    href: 'https://github.com/benvinegar/counterscale'
  },
  {
    folder: 'residream-blog-status',
    assets: 'public/site-ui',
    manifest: 'site-ui.json',
    title: 'Website status',
    name: 'UptimeFlare',
    href: 'https://github.com/lyc8503/UptimeFlare'
  },
  {
    folder: 'residream-blog-clip',
    assets: 'public/site-ui',
    manifest: 'site-ui.json',
    title: 'Cloud clipboard',
    name: 'Clip9',
    href: 'https://github.com/Jonnyan404/clip9'
  }
]
const requested = process.argv.slice(2)
const build = requested[0] === '--build'
if (build) requested.shift()
const clientOnly = requested.includes('--client-only')
if (clientOnly) requested.splice(requested.indexOf('--client-only'), 1)
const targets = requested.length
  ? sites.filter((site) => site.folder === `residream-blog-${requested[0]}`)
  : sites
if (requested.length > 1 || !targets.length)
  throw new Error('Usage: bun run ui:sync [stats|status|clip] [--client-only]')

// Check all destinations before changing the first snapshot.
await Promise.all(targets.map(({ folder }) => readFile(join(projects, folder, 'package.json'))))
const generatedBy = 'residream-blog/scripts/sync-site-ui.ts'
const client = await readFile(join(source, 'client.js'))
const destination = (site: (typeof sites)[number]) => ({
  path: join(projects, site.folder, site.manifest),
  assets: join(projects, site.folder, site.assets)
})
if (clientOnly) {
  await installClient(targets.map(destination), generatedBy, client)
  for (const site of targets) console.log(`${site.folder}: client.js synced`)
} else {
  if (build) execFileSync('bun', ['run', 'build'], { cwd: root, stdio: 'inherit' })
  const { buildSiteUI, normalFonts } = await import('../packages/site-ui/build')
  const { renderFooter, renderHeader } = await import('../packages/site-ui/render')
  const { theme } = await import('../src/site.config')
  const config = theme as SiteConfig
  // Sub-sites are built independently. Keep the year out of their saved HTML.
  const footerConfig = {
    ...config,
    footer: { ...config.footer, year: config.footer.year?.replace(/^© \d{4}$/, '© {{year}}') }
  }
  const { css, fonts } = await buildSiteUI(root, config)
  const bootstrap = await readFile(join(source, 'bootstrap.js'), 'utf8')
  // The app list and inline header/footer are not part of the cached files.
  const files = new Map<string, Buffer>([
    ['style.css', Buffer.from(css)],
    ['client.js', client],
    ['fonts/README.md', await readFile(join(source, 'fonts/README.md'))],
    ['LICENSE', await readFile(join(root, 'LICENSE'))]
  ])
  const hash = createHash('sha256').update(css).update(client)
  for (const [name, path] of fonts) {
    const content = await readFile(path)
    files.set(`fonts/${name}`, content)
    hash.update(name).update(content)
  }
  const version = hash.digest('hex').slice(0, 16)

  const snapshots = targets.map((site) => {
    const base = `/site-ui/${version}`
    const manifest = {
      generatedBy,
      version,
      stylesheet: `${base}/style.css`,
      client: `${base}/client.js`,
      fontPreloads: normalFonts(css, base),
      bootstrap,
      header: renderHeader(config, 'https://residream.com', {
        navigation: false,
        pageTitle: site.title
      }),
      footer: renderFooter(footerConfig, 'https://residream.com', site)
    }
    return { ...destination(site), manifest }
  })
  await installSnapshots(snapshots, files)
  for (const site of targets) console.log(`${site.folder}: UI ${version}`)
}
