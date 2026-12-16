import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { routeStyles } from '../src/plugins/route-styles.ts'

test('only hint missing local styles shared by all destinations of the same kind', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'route-styles-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const pages = []
  async function add(pathname, names) {
    pages.push({ pathname })
    const folder = join(root, pathname)
    await mkdir(folder, { recursive: true })
    const tags = names.map((name) => `<link rel="stylesheet" href="/_astro/${name}.css">`).join('')
    const external = '<link rel="stylesheet" href="https://example.org/external.css">'
    await writeFile(join(folder, 'index.html'), `<head>${tags}${external}</head><main>Text</main>`)
  }
  const hints = async (path) => {
    const page = await readFile(join(root, path, 'index.html'), 'utf8')
    assert.ok(page.endsWith('</head><main>Text</main>'))
    return Array.from(page.matchAll(/<meta name="rd-css-(\w+)" content="([^"]+)">/g), (match) =>
      match.slice(1)
    )
  }
  await add('/', ['base'])
  await add('en/blog/2/', ['base'])
  await add('blog/a', ['base', 'post', 'comments', 'single'])
  await add('/en/blog/a/', ['base', 'post', 'comments'])
  await add('projects', ['base', 'comments'])
  await add('other', ['base'])
  pages.push({ pathname: 'blog/999' })
  await routeStyles.hooks['astro:build:done']({ dir: pathToFileURL(root + '/'), pages })
  const missing = [
    ['post', '/_astro/post.css /_astro/comments.css'],
    ['page', '/_astro/comments.css']
  ]
  assert.deepEqual(await hints('/'), missing)
  assert.deepEqual(await hints('en/blog/2'), missing)
  assert.deepEqual(await hints('blog/a'), [])
  assert.deepEqual(await hints('projects'), [['post', '/_astro/post.css']])
  assert.deepEqual(await hints('other'), [])
})
