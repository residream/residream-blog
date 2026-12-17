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

test('keep homepage fonts ahead of local styles and the responsive avatar', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'route-styles-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const viewport = '<meta content="width=device-width" name="viewport">'
  const font = '<link rel="preload" href="/_astro/fonts/a.woff2" as="font" crossorigin>'
  const css =
    '<link rel="stylesheet" href="/_astro/main.abc.css"><link rel="stylesheet" href="/_astro/page.def.css">'
  const srcset = '/_astro/a.abc.webp 192w, /_astro/b.def.webp 320w'
  const inline = '<style>body{margin:0}</style>'
  const title = '<title>Home</title>'
  const intro = '<head>' + viewport + inline + font + title + css + '</head>'
  const body =
    '<section id="content-header"><img src="/_astro/b.def.webp" srcset="' +
    srcset +
    '" sizes="7rem" fetchpriority="high"></section>'
  async function render(pathname, html) {
    const folder = join(root, pathname)
    await mkdir(folder, { recursive: true })
    const file = join(folder, 'index.html')
    await writeFile(file, html)
    await routeStyles.hooks['astro:build:done']({
      dir: pathToFileURL(root + '/'),
      pages: [{ pathname }]
    })
    return readFile(file, 'utf8')
  }
  for (const path of ['/', 'en/']) {
    const image =
      '<link rel="preload" as="image" media="(min-width: 48rem)" imagesrcset="' +
      srcset +
      '" imagesizes="7rem" fetchpriority="high">'
    const expected = '<head>' + viewport + font + image + inline + css + title + '</head>' + body
    assert.equal(await render(path, intro + body), expected)
    assert.equal(await render(path, expected), expected)
  }
  assert.equal(await render('/en/blog/', intro + body), intro + body)
  for (const original of [
    intro.replace(viewport, ''),
    intro.replace(font, ''),
    intro.replace(css, inline + css),
    intro.replace(css, css.replace('><', '>' + inline + '<'))
  ]) {
    assert.equal(await render('/', original + body), original + body)
  }
  const external = body.replace('/_astro/a.abc.webp', 'https://example.com/avatar.webp')
  assert.doesNotMatch(await render('/', intro + external), /imagesrcset=/)
})
