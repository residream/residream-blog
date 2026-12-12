import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

import { writeHanIndexes } from '../packages/pure/utils/han-index.ts'

async function example(t) {
  const root = await mkdtemp(join(tmpdir(), 'han-index-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'pagefind')
  await mkdir(join(dir, 'fragment'), { recursive: true })
  const texts = ['题\u200b解 云剪贴板 𠀀', '题目如何解答', '这题可以解', 'Native match']
  const hits = []
  const entries = texts.map((text, i) => ({
    id: `zh-cn_${i}`,
    data: async () => {
      hits.push(i)
      return {
        content: text.replace(/\u200b/g, ''),
        meta: { title: i === 0 ? '题解' : text },
        url: `/post/${i}`,
        filters: { kind: [i === 3 ? 'other' : 'post'] }
      }
    }
  }))
  for (const [i, content] of texts.entries()) {
    const fragment = 'pagefind_dcd' + JSON.stringify({ content })
    await writeFile(join(dir, 'fragment', `${entries[i].id}.pf_fragment`), gzipSync(fragment))
  }
  await writeHanIndexes(dir)
  const index = JSON.parse(await readFile(join(dir, 'han-zh-cn.json'), 'utf8'))
  const ui = join(root, 'scripts/search/pagefind.js')
  await mkdir(join(root, 'scripts/search'), { recursive: true })
  await copyFile(new URL('../public/scripts/search/pagefind.js', import.meta.url), ui)
  await writeFile(join(root, 'package.json'), '{"type":"module"}')
  await writeFile(
    join(dir, 'pagefind.js'),
    'export const createInstance = (options) => globalThis.stubPagefind.createInstance(options)'
  )
  const stub = {
    createInstance() {
      return this
    },
    async search(term, { filters } = {}) {
      const results =
        term === null
          ? entries
          : term === '题解'
            ? [entries[3]]
            : term === '题'
              ? entries.slice(0, 2)
              : []
      return {
        results: results.filter((e) => !filters?.kind || e !== entries[3])
      }
    },
    async destroy() {},
    async preload() {}
  }
  globalThis.stubPagefind = stub
  globalThis.document = { documentElement: { lang: 'zh-CN' } }
  t.after(() => {
    delete globalThis.document
    delete globalThis.stubPagefind
  })
  const api = await import(pathToFileURL(ui).href)
  const load = t.mock.method(globalThis, 'fetch', async () => Response.json(index))
  return { api, index, dir, hits, load, stub }
}

const ids = (result) => result.results.map((entry) => entry.id)

test('Han hints retain native hits, title order, filtered totals and separate search terms', async (t) => {
  const { api, hits, load } = await example(t)
  await api.search('Astro')
  assert.equal(load.mock.callCount(), 0)
  assert.deepEqual(ids(await api.search('题解')), ['zh-cn_0', 'zh-cn_3'])
  assert.deepEqual(hits, [0, 3])
  const filtered = await api.search('题解', { filters: { kind: 'post' } })
  assert.deepEqual(ids(filtered), ['zh-cn_0'])
  assert.deepEqual(filtered.filters, { kind: { post: 1 } })
  assert.deepEqual(filtered.totalFilters, { kind: { post: 1, other: 1 } })
  assert.equal(filtered.unfilteredResultCount, 2)
  assert.deepEqual(ids(await api.search('题 解')), ['zh-cn_0', 'zh-cn_1', 'zh-cn_2'])
  assert.deepEqual(ids(await api.search('"题解"')), ['zh-cn_0'])
  assert.deepEqual(ids(await api.search('𠀀')), ['zh-cn_0'])
  assert.equal(load.mock.callCount(), 1)
  assert.deepEqual(hits, [0, 3, 1, 2])
})

test('missing, invalid, incompatible or damaged hints fall back to all fragments', async (t) => {
  const { api, index, hits, load } = await example(t)
  for (const response of [
    new Response(null, { status: 404 }),
    new Response('{'),
    Response.json({ ...index, version: 2 }),
    Response.json({ ...index, pages: { ...index.pages, 'zh-cn_0': '' } })
  ]) {
    load.mock.mockImplementation(async () => response)
    hits.length = 0
    assert.deepEqual(ids(await api.search('云剪贴板')), ['zh-cn_0'])
    assert.deepEqual(hits, [0, 1, 2, 3])
    await api.destroy()
  }
})

test('unknown Pagefind fragment layouts never produce exclusion hints', async (t) => {
  const { dir, index } = await example(t)
  await writeFile(join(dir, 'fragment', 'zh-cn_dead.pf_fragment'), gzipSync('future format'))
  await assert.rejects(writeHanIndexes(dir), /Unsupported Pagefind fragment/)
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'han-zh-cn.json'), 'utf8')), index)
})

test('a broad first search skips the hints and keeps all fragments available', async (t) => {
  const { api, hits, load } = await example(t)
  assert.deepEqual(ids(await api.search('题')), ['zh-cn_0', 'zh-cn_1', 'zh-cn_2'])
  assert.deepEqual(ids(await api.search('云剪贴板')), ['zh-cn_0'])
  assert.deepEqual(hits, [0, 1, 2, 3])
  assert.equal(load.mock.callCount(), 0)
})

test('switching languages during a search isolates both indexes and reuses their fragments', async (t) => {
  const { api, hits, load, stub } = await example(t)
  const gate = Promise.withResolvers()
  const created = []
  const destroyed = []
  stub.createInstance = () => {
    const lang = document.documentElement.lang
    created.push(lang)
    return {
      async search(term, options) {
        if (lang === 'en') return { results: [] }
        if (term) await gate.promise
        return stub.search(term, options)
      },
      async destroy() {
        destroyed.push(lang)
      }
    }
  }
  const first = api.search('云剪贴板')
  document.documentElement.lang = 'en'
  assert.deepEqual(ids(await api.search('云剪贴板')), [])
  gate.resolve()
  assert.deepEqual(ids(await first), ['zh-cn_0'])
  assert.deepEqual(ids(await api.search('云剪贴板')), [])
  document.documentElement.lang = 'zh-CN'
  assert.deepEqual(ids(await api.search('云剪贴板')), ['zh-cn_0'])
  assert.deepEqual(hits, [0])
  assert.deepEqual(created, ['zh-CN', 'en'])
  assert.deepEqual(
    load.mock.calls.map(({ arguments: [url] }) => url.pathname.split('/').pop()),
    ['han-en.json', 'han-zh-cn.json']
  )
  await api.destroy()
  assert.deepEqual(destroyed, created)
})

test('disposal discards pending results and failed preloads do not hide search errors', async (t) => {
  const { api, stub, load } = await example(t)
  const block = Promise.withResolvers()
  stub.search = () => block.promise
  const pending = api.search('题解')
  const closing = api.destroy()
  block.resolve({ results: [{ id: 'stale' }] })
  assert.deepEqual(ids(await pending), [])
  await closing
  assert.equal(load.mock.callCount(), 0)
  stub.preload = async () => {
    throw new Error('preload failed')
  }
  stub.search = async () => {
    throw new Error('search failed')
  }
  await api.preload('test')
  await assert.rejects(api.search('test'), /search failed/)
})
