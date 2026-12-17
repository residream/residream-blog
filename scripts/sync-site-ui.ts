import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildSiteUI, normalFonts } from '../packages/site-ui/build'
import { renderFooter, renderHeader, type SiteConfig } from '../packages/site-ui/render'
import { theme } from '../src/site.config'
import { installSnapshots } from './install-snapshots'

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
const targets = requested.length
  ? sites.filter((site) => site.folder === `residream-blog-${requested[0]}`)
  : sites
if (requested.length > 1 || !targets.length)
  throw new Error('Usage: bun run ui:sync [stats|status|clip]')

// Check all destinations before changing the first snapshot.
await Promise.all(targets.map(({ folder }) => readFile(join(projects, folder, 'package.json'))))
const config = theme as SiteConfig
const { css, fonts } = await buildSiteUI(root, config)
const bootstrap = await readFile(join(source, 'bootstrap.js'), 'utf8')
// The app list and inline header/footer are not part of the cached files.
const files = new Map<string, Buffer>([
  ['style.css', Buffer.from(css)],
  ['client.js', await readFile(join(source, 'client.js'))],
  ['fonts/README.md', await readFile(join(source, 'fonts/README.md'))],
  ['LICENSE', await readFile(join(root, 'LICENSE'))]
])
const hash = createHash('sha256').update(css).update(files.get('client.js')!)
for (const [name, path] of fonts) {
  const content = await readFile(path)
  files.set(`fonts/${name}`, content)
  hash.update(name).update(content)
}
const version = hash.digest('hex').slice(0, 16)

const snapshots = targets.map((site) => {
  const target = join(projects, site.folder)
  const base = `/site-ui/${version}`
  const manifest = {
    generatedBy: 'residream-blog/scripts/sync-site-ui.ts',
    version,
    stylesheet: `${base}/style.css`,
    client: `${base}/client.js`,
    fontPreloads: normalFonts(css, base),
    bootstrap,
    header: renderHeader(config, 'https://residream.com', {
      navigation: false,
      pageTitle: site.title
    }),
    footer: renderFooter(config, 'https://residream.com', site)
  }
  return { path: join(target, site.manifest), assets: join(target, site.assets), manifest }
})
await installSnapshots(snapshots, files)
for (const site of targets) console.log(`${site.folder}: UI ${version}`)
