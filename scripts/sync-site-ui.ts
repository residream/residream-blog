import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildSiteUI } from '../packages/site-ui/build'
import { renderFooter, renderHeader, type SiteConfig } from '../packages/site-ui/render'
import { theme } from '../src/site.config'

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
const hash = createHash('sha256')
  .update(css)
  .update(await readFile(join(source, 'client.js')))
for (const [name, path] of fonts) hash.update(name).update(await readFile(path))
const version = hash.digest('hex').slice(0, 16)

// Each destination owns a complete snapshot; no site needs the blog at runtime.
for (const site of targets) {
  const target = join(projects, site.folder)
  const assetsRoot = join(target, site.assets)
  const output = join(assetsRoot, version)
  await mkdir(output, { recursive: true })
  await writeFile(join(output, 'style.css'), css)
  await cp(join(source, 'client.js'), join(output, 'client.js'))
  await mkdir(join(output, 'fonts'), { recursive: true })
  for (const [name, path] of fonts) await cp(path, join(output, 'fonts', name))
  await cp(join(source, 'fonts/README.md'), join(output, 'fonts/README.md'))
  await cp(join(root, 'LICENSE'), join(output, 'LICENSE'))
  const base = `/site-ui/${version}`
  const manifest = {
    generatedBy: 'residream-blog/scripts/sync-site-ui.ts',
    version,
    stylesheet: `${base}/style.css`,
    client: `${base}/client.js`,
    bootstrap,
    header: renderHeader(config, 'https://residream.com', {
      navigation: false,
      pageTitle: site.title
    }),
    footer: renderFooter(config, 'https://residream.com', site)
  }
  const manifestPath = join(target, site.manifest)
  let previous: { generatedBy?: string; version?: string } = {}
  try {
    previous = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch {}
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  if (
    previous.generatedBy === manifest.generatedBy &&
    previous.version !== version &&
    /^[a-f0-9]{16}$/.test(previous.version || '')
  ) {
    await rm(join(assetsRoot, previous.version!), { recursive: true, force: true })
  }
  console.log(`${site.folder}: UI ${version}`)
}
