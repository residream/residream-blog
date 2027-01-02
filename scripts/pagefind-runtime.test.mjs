import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as pagefind from 'pagefind'

import {
  prepareSearchRuntime,
  surfaceSearchErrors
} from '../packages/pure/utils/pagefind-runtime.ts'
import { writeSearchAssets } from '../src/plugins/search-assets.ts'

async function build(t) {
  const root = await mkdtemp(join(tmpdir(), 'pagefind-runtime-'))
  const dir = join(root, 'pagefind')
  t.after(async () => {
    await pagefind.close()
    await rm(root, { force: true, recursive: true })
  })
  const { index } = await pagefind.createIndex()
  await index.addCustomRecord({ url: '/test', content: 'example', language: 'en' })
  const { errors } = await index.writeFiles({ outputPath: dir })
  assert.deepEqual(errors, [])
  await prepareSearchRuntime(dir)
  return { root, dir }
}

test('the installed Pagefind emits the expected worker and browser code', async (t) => {
  const { dir } = await build(t)
  for (const name of ['pagefind.js', 'pagefind-worker.js']) {
    const code = await readFile(join(dir, name), 'utf8')
    assert.ok(code.includes('if(!response.ok)'))
    assert.ok(!code.includes('Failed to load the index chunk'))
    assert.throws(() => surfaceSearchErrors(code), /Unexpected Pagefind runtime/)
    assert.throws(() => surfaceSearchErrors('changed version'), /upgrading/)
  }
})

test('listing documents does not block on word shards, and the next query reads them', async (t) => {
  const { root, dir } = await build(t)
  await writeFile(join(root, 'package.json'), '{"type":"module"}')
  const requests = []
  const wordCacheModes = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url, 'https://local.invalid').pathname
    assert.ok(path.startsWith('/pagefind/'))
    if (path.endsWith('.pf_index')) wordCacheModes.push(options.cache)
    requests.push(path)
    return new Response(await readFile(join(root, path)))
  })
  const runtime = await import(pathToFileURL(join(dir, 'pagefind.js')).href)
  const api = runtime.createInstance({ basePath: '/pagefind/', language: 'en' })
  t.after(() => api.destroy())
  const shards = () => requests.filter((url) => url.endsWith('.pf_index'))
  const pages = await api.search(null)
  assert.equal(pages.results.length, 1)
  assert.deepEqual(shards(), [])
  const found = await api.search('example')
  assert.deepEqual(
    found.results.map((entry) => entry.id),
    pages.results.map((entry) => entry.id)
  )
  assert.ok(shards().length > 0)
  assert.equal(new Set(shards()).size, shards().length)
  assert.ok(wordCacheModes.every((mode) => mode === 'default'))

  wordCacheModes.length = 0
  const retry = await import(pathToFileURL(join(dir, 'pagefind.js')).href + '?retry=1')
  const recovered = retry.createInstance({ basePath: '/pagefind/', language: 'en' })
  t.after(() => recovered.destroy())
  assert.equal((await recovered.search('example')).results.length, 1)
  assert.ok(wordCacheModes.length && wordCacheModes.every((mode) => mode === 'reload'))
})

test('only programs are versioned, independently of article updates', async (t) => {
  const { root, dir } = await build(t)
  const adapter = join(root, 'scripts/search/pagefind.js')
  await mkdir(join(root, 'scripts/search'), { recursive: true })
  await copyFile(new URL('../public/scripts/search/pagefind.js', import.meta.url), adapter)
  const folder = await writeSearchAssets(root)
  assert.match(folder, /^_astro\/search-[0-9a-f]{20}$/)
  const files = await readdir(join(root, folder))
  assert.deepEqual(files.sort(), [
    'engine.js',
    'pagefind-worker.js',
    'pagefind.js',
    'wasm.en.pagefind',
    'wasm.unknown.pagefind'
  ])
  const read = (name) => readFile(join(root, folder, name), 'utf8')
  assert.match(await read('pagefind.js'), /new URL\('\.\/engine\.js'/)
  assert.match(await read('engine.js'), /pagefind-worker\.js",import\.meta\.url/)
  assert.match(await read('pagefind-worker.js'), /self\.location\.href/)
  await writeFile(join(dir, 'pagefind-entry.json'), '{}')
  await writeFile(join(dir, 'han-en.json'), 'updated')
  assert.equal(await writeSearchAssets(root), folder)
  await writeFile(join(dir, 'wasm.en.pagefind'), 'updated')
  const next = await writeSearchAssets(root)
  assert.notEqual(next, folder)
  await writeFile(adapter, (await readFile(adapter, 'utf8')) + '\n')
  assert.notEqual(await writeSearchAssets(root), next)
  await writeFile(join(dir, 'pagefind-worker.js'), 'new format')
  await assert.rejects(writeSearchAssets(root), /Unexpected search asset/)
})
