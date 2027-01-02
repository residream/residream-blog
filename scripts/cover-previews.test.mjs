import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'

import { coverPreviews } from '../src/plugins/cover-previews.ts'

test('only add small inline previews to marked covers and reuse them across pages', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cover-previews-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const preview = coverPreviews(pathToFileURL(dir + '/'))
  await mkdir(join(dir, '_astro'))
  const file = join(dir, '_astro', 'photo.hash.webp')
  const make = (background) =>
    sharp({ create: { width: 128, height: 80, channels: 3, background } })
      .webp()
      .toBuffer()
  await writeFile(file, await make('#737297'))
  const image = '<img alt="Original" src="/_astro/photo.hash.webp" width="128" height="80">'
  const element = (kind) => `<a data-cover="${kind}" href="/blog/post"> ${image}</a>`
  const html = await preview(element('list'))
  const url = html.match(/url\(data:image\/webp;base64,([a-zA-Z0-9+/=]+)\)/)
  assert.ok(url)
  assert.ok(html.includes(image))
  const data = await sharp(Buffer.from(url[1], 'base64')).metadata()
  assert.equal(data.width, 32)
  assert.equal(data.height, 20)
  assert.equal(await preview(html), html)
  await writeFile(file, await make('#fefefe'))
  for (const kind of ['hero', 'project']) assert.ok((await preview(element(kind))).includes(url[0]))
})

test('large figures keep the original source and reserve the same space at every density', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'responsive-figure-'))
  t.after(async () => rm(dir, { recursive: true, force: true }))
  const preview = coverPreviews(pathToFileURL(dir + '/'))
  await mkdir(join(dir, '_astro'))
  const path = join(dir, '_astro', 'figure.webp')
  const width = 1600
  const height = 700
  const pixels = Buffer.alloc(width * height * 3)
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 7 + (i >> 3)) % 253
  const original = await sharp(pixels, { raw: { width, height, channels: 3 } })
    .webp()
    .toBuffer()
  await writeFile(path, original)
  const img =
    '<img class="zoomable" width="1600" height="700" loading="lazy" alt="Diagram" src="/_astro/figure.webp">'
  const html = await preview('<p>' + img + '</p>')
  assert.match(html, /<picture data-cover="inline"/)
  assert.match(html, /sizes="125vw"/)
  assert.match(html, /aspect-ratio:1600\/700/)
  assert.ok(html.includes('alt="Diagram" src="/_astro/figure.webp"'))
  assert.ok(html.includes('/_astro/figure.webp 1600w'))
  const [, href] = html.match(/srcset="(\/_astro\/figure-800\.[a-f0-9]+\.webp) 800w/)
  const small = await readFile(join(dir, href))
  assert.equal((await sharp(small).metadata()).width, 800)
  assert.ok(small.length < original.length)
  assert.deepEqual(await readFile(path), original)
  assert.equal(await preview(html), html)
  for (const attr of ['style="width:100%"', 'srcset="x.webp 2x"', 'data-zoom-src="/large.png"']) {
    const custom = img.replace('<img ', '<img ' + attr + ' ')
    assert.ok(!(await preview('<p>' + custom + '</p>')).includes('<picture'))
  }
})

test('preview isolated local illustrations without changing the image or reprocessing it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'inline-preview-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const preview = coverPreviews(pathToFileURL(dir + '/'))
  await mkdir(join(dir, '_astro'))
  await sharp({ create: { width: 640, height: 320, channels: 3, background: '#838598' } })
    .webp()
    .toFile(join(dir, '_astro', 'card.webp'))
  const img = '<img alt="figure" class="zoomable" width="640" height="320" src="/_astro/card.webp">'
  const html = await preview('<p>' + img + '</p>')
  assert.ok(html.includes('data-cover="inline"'))
  assert.ok(html.includes('--inline-width:640px;'))
  assert.ok(html.endsWith(img + '</p>'))
  const url = html.match(/base64,([a-zA-Z0-9+/=]+)\)/)
  assert.ok(url)
  const meta = await sharp(Buffer.from(url[1], 'base64')).metadata()
  assert.equal(meta.width, 20)
  assert.equal(meta.height, 10)
  assert.equal(await preview(html), html)
  for (const markup of [
    '<p style="color:red">' + img + '</p>',
    '<p>Note ' + img + '</p>',
    '<p>' + img + ' Caption</p>',
    '<p>' + img + img + '</p>',
    '<p>' + img.replace('width="640"', '') + '</p>',
    '<p>' + img.replace('/_astro/', 'https://example.org/_astro/') + '</p>',
    '<p>' + img.replace('card.webp', '../card.webp') + '</p>'
  ])
    assert.equal(await preview(markup), markup)
})

test('leave regular images, non-local sources and existing inline styles alone', async () => {
  const preview = coverPreviews(new URL('file:///'))
  for (const html of [
    '<img src="/_astro/photo.webp">',
    '<a data-cover="list"><img src="https://example.org/photo.webp"></a>',
    '<a data-cover="hero"><img src="/_astro/../photo.webp"></a>',
    '<a data-cover="project" style="color:red"><img src="/_astro/photo.webp"></a>',
    '<a style="color:red" data-cover="list"><img src="/_astro/photo.webp"></a>',
    '<a data-cover="list"><span></span><img src="/_astro/photo.webp"></a>'
  ]) {
    assert.equal(await preview(html), html)
  }
})
