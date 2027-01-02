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

test('a failed background warm-up does not hide current matches or repeat on every keystroke', async (t) => {
  const { api, stub } = await example(t)
  const warm = t.mock.method(stub, 'preload', async () => {
    throw new Error('offline')
  })
  await api.search('Astro')
  assert.equal(warm.mock.callCount(), 0)
  assert.deepEqual(ids(await api.search('题解')), ['zh-cn_0', 'zh-cn_3'])
  assert.deepEqual(ids(await api.search('"题解"')), ['zh-cn_0'])
  assert.equal(warm.mock.callCount(), 1)
})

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

test('long Han queries share one hint request while filters are pending', async (t) => {
  const { api, stub, load } = await example(t)
  const filters = Promise.withResolvers()
  stub.filters = () => filters.promise
  await api.options({ onSearchError: assert.fail })
  const first = api.search('剪贴板')
  const second = api.search('云剪贴板')
  assert.equal(load.mock.callCount(), 1)
  filters.resolve({})
  for (const query of [first, second]) assert.deepEqual(ids(await query), ['zh-cn_0'])
  assert.equal(load.mock.callCount(), 1)
  await api.destroy()
})

test('short broad terms still skip hints, even when followed by a long term', async (t) => {
  const { api, stub, load } = await example(t)
  const search = stub.search
  stub.search = (term, options) => search(term === '一个' ? '题' : term, options)
  await api.search('一个')
  assert.deepEqual(ids(await api.search('云剪贴板')), ['zh-cn_0'])
  assert.equal(load.mock.callCount(), 0)
  await api.destroy()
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
  assert.equal(load.mock.callCount(), 1)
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
    ['han-zh-cn.json', 'han-en.json']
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

test('a lost fragment retries once without losing the literal query or selected filters', async (t) => {
  const { api, stub } = await example(t)
  const failures = []
  let instances = 0
  let closed = 0
  const searches = []
  stub.createInstance = (options) => {
    assert.equal('onSearchError' in options, false)
    const first = ++instances === 1
    return {
      async filters() {
        return {}
      },
      async destroy() {
        closed++
      },
      async search(term, options) {
        if (term) searches.push([term, options.filters])
        const result = await stub.search(term, options)
        if (!first || term !== null) return result
        return {
          results: result.results.map((entry) => ({
            ...entry,
            async data() {
              throw new Error('fragment unavailable')
            }
          }))
        }
      }
    }
  }
  const filters = { kind: ['post'] }
  await api.options({ onSearchError: (term) => failures.push(term) })
  assert.deepEqual(ids(await api.search('云剪贴板', { filters })), ['zh-cn_0'])
  assert.deepEqual(
    searches.filter(([, value]) => value === filters),
    [
      ['云剪贴板', filters],
      ['云剪贴板', filters]
    ]
  )
  assert.deepEqual(failures, [])
  assert.equal(instances, 2)
  await api.destroy()
  assert.equal(closed, 2)
})

test('a failed search terminates, and a genuine empty result stays empty', async (t) => {
  const { api, stub } = await example(t)
  const errors = []
  let attempts = 0
  stub.filters = async () => ({})
  stub.search = async () => {
    if (++attempts < 3) throw new Error('missing index')
    return { results: [] }
  }
  await api.options({ onSearchError: (term) => errors.push(term) })
  assert.deepEqual(ids(await api.search('Cloud')), [])
  assert.equal(attempts, 2)
  assert.deepEqual(errors, ['Cloud'])
  assert.deepEqual(ids(await api.search('no match')), [])
  assert.equal(attempts, 3)
  assert.deepEqual(errors, ['Cloud'])
  await api.destroy()
})

test('manual retry uses a fresh index after a persistent outage', async (t) => {
  const { api, stub } = await example(t)
  const failures = []
  const destroyed = []
  let created = 0
  stub.createInstance = () => {
    const id = ++created
    return {
      async filters() {
        return {}
      },
      async search() {
        return {
          results: [1, 2].map((row) => ({
            id: row,
            async data() {
              if (id < 3) throw new Error('missing fragment')
              return row
            }
          }))
        }
      },
      async destroy() {
        destroyed.push(id)
      }
    }
  }
  await api.options({ onSearchError: (term) => failures.push(term) })
  const results = async () => {
    const { results } = await api.search('test')
    return Promise.all(results.map((entry) => entry.data()))
  }
  await results()
  assert.deepEqual(failures, ['test'])
  assert.deepEqual(destroyed, [1, 2])
  assert.equal(created, 2)
  assert.deepEqual(await results(), [1, 2])
  assert.equal(created, 3)
  await api.destroy()
  assert.deepEqual(destroyed, [1, 2, 3])
})

test('overlapping reads keep their own excerpts without blocking unrelated hits', async (t) => {
  const { api, stub } = await example(t)
  const gate = Promise.withResolvers()
  const shared = {}
  stub.search = async (term) => ({
    results: [
      {
        id: 'article',
        async data() {
          await gate.promise
          shared.sub_results = [term]
          return shared
        }
      },
      { id: 'other', data: async () => ({ excerpt: term }) }
    ]
  })
  const first = (await api.search('WordPress')).results[0].data()
  const { results } = await api.search('Astro')
  const second = results[0].data()
  assert.deepEqual(await results[1].data(), { excerpt: 'Astro' })
  gate.resolve()
  assert.deepEqual(await Promise.all([first, second]), [
    { sub_results: ['WordPress'] },
    { sub_results: ['Astro'] }
  ])
  await api.destroy()
})

test('concurrent missing result data uses one replacement index', async (t) => {
  const { api, stub } = await example(t)
  let count = 0
  stub.createInstance = () => {
    const id = ++count
    return {
      async search() {
        return {
          results: [1, 2, 3].map((n) => ({
            id: n,
            async data() {
              if (id === 1) throw new Error('missing fragment')
              return n
            }
          }))
        }
      },
      async destroy() {}
    }
  }
  const { results } = await api.search('Cloud')
  assert.deepEqual(await Promise.all(results.map((e) => e.data())), [1, 2, 3])
  assert.equal(count, 2)
  await api.destroy()
})

test('a delayed failure cannot disturb a more recent search', async (t) => {
  const { api, stub } = await example(t)
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  const errors = []
  const search = stub.search
  stub.filters = async () => ({})
  stub.search = (term, opts) => {
    if (term !== 'previous') return search(term, opts)
    started.resolve()
    return gate.promise
  }
  await api.options({ onSearchError: (term) => errors.push(term) })
  const pending = api.search('previous')
  await started.promise
  assert.deepEqual(ids(await api.search('题')), ['zh-cn_0', 'zh-cn_1', 'zh-cn_2'])
  gate.reject(new Error('late failure'))
  assert.deepEqual(ids(await pending), [])
  assert.deepEqual(errors, [])
  await api.destroy()
})

test('slow filters and result fragments within the fetch deadline stay on one index', async (t) => {
  const { api, stub } = await example(t)
  const filters = Promise.withResolvers()
  const fragment = Promise.withResolvers()
  const failures = []
  let created = 0
  stub.createInstance = () => {
    created++
    return stub
  }
  stub.filters = () => filters.promise
  stub.search = async () => ({ results: [{ id: 'sample', data: () => fragment.promise }] })
  await api.options({ onSearchError: (term) => failures.push(term) })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const choices = api.filters()
  const query = api.search('Cloud')
  t.mock.timers.tick(4900)
  filters.resolve({ tag: { example: 1 } })
  const result = await query
  assert.deepEqual(await choices, { tag: { example: 1 } })
  const data = result.results[0].data()
  t.mock.timers.tick(4900)
  fragment.resolve({ url: '/test' })
  assert.deepEqual(await data, { url: '/test' })
  assert.equal(created, 1)
  assert.deepEqual(failures, [])
  await api.destroy()
})
