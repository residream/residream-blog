// Keep the active language, fragment cache and worker together. A failed
// module import can be cached until navigation, so retry it at a new URL.
const sessions = new Map()
const pending = new Set()
const language = () => document.documentElement.lang.toLowerCase()
const primary = language()
let generation = 0
let reload = 0

// Filters may need the entry, WASM and metadata before loading their own
// chunks. Give each API call room for multiple 8s fetches, while keeping a
// deadline on a stalled worker even if AbortSignal.timeout isn't available.
const SEARCH_TIMEOUT = 25000
function bounded(operation, timeoutMs = 8000) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Search timed out')), timeoutMs)
  })
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer))
}

const runtime = new URL('../../pagefind/pagefind.js', import.meta.url)
const bundle = await bounded(import(runtime.href)).catch(() => null)
export let createInstance = bundle?.createInstance

function session() {
  const lang = language()
  if (!sessions.has(lang)) sessions.set(lang, { lang, revision: 0 })
  return sessions.get(lang)
}

function start(scope) {
  const index = { lang: scope.lang, fragmentCache: new WeakMap(), reads: new Map() }
  scope.index = index
  return index
}

async function withIndex(run, scope = session()) {
  const index = scope.index ?? start(scope)
  if (!index.api) {
    if (!scope.create) {
      if (scope.lang === primary && !scope.retry && createInstance) scope.create = createInstance
      else {
        // The primary import above counts as the first attempt.
        if (scope.lang === primary && !scope.retry) throw new Error('Search module unavailable')
        const url = new URL(runtime)
        if (scope.lang !== primary) url.search = 'alternate'
        if (scope.retry) url.searchParams.set('retry', String(++reload))
        index.loading ??= bounded(import(url.href))
        scope.create = (await index.loading).createInstance
        if (scope.lang === primary) createInstance = scope.create
      }
    }
    if (scope.lang !== language() || sessions.get(scope.lang) !== scope || index !== scope.index)
      return
    index.api ??= scope.create(scope.options)
  }
  return track(run(index))
}

function track(operation) {
  const promise = bounded(operation, SEARCH_TIMEOUT)
  pending.add(promise)
  const cleanup = () => pending.delete(promise)
  promise.then(cleanup, cleanup)
  return promise
}

async function discard(scope) {
  const previous = scope.index
  scope.index = undefined
  scope.create = undefined
  scope.retry = true
  if (previous?.api)
    await bounded(Promise.resolve().then(() => previous.api.destroy()), 4500).catch(() => {})
}

export async function destroy() {
  generation++
  const previous = [...sessions.values()]
  sessions.clear()
  await Promise.allSettled([...pending])
  await Promise.all(previous.map(discard))
}

export async function options({ onSearchError, ...value }) {
  const scope = session()
  scope.onSearchError = onSearchError
  scope.options = { ...scope.options, ...value }
  if (scope.index?.api) return track(scope.index.api.options(value))
}

export const init = () => withIndex(({ api }) => api.init())
const loadFilters = (index) => (index.filters ??= index.api.filters())
export async function filters() {
  const scope = session()
  try {
    return (await withIndex(loadFilters, scope)) ?? {}
  } catch (error) {
    // The UI requests filters speculatively. Search will check the same
    // promise and retry the complete query, including its selected filters.
    if (!scope.onSearchError) throw error
    return {}
  }
}
export const mergeIndex = (...args) => withIndex(({ api }) => api.mergeIndex(...args))
export const debouncedSearch = (...args) => withIndex(({ api }) => api.debouncedSearch(...args))
export const preload = (...args) => withIndex(({ api }) => api.preload(...args)).catch(() => {})

const escapeHtml = (text) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[char]
  )

async function loadHints(lang) {
  try {
    if (!/^[a-z-]+$/.test(lang)) return
    const url = new URL(`../../pagefind/han-${lang}.json`, import.meta.url)
    const response = await fetch(url, { signal: AbortSignal.timeout(1600) })
    if (!response.ok) return
    const { version, common, pages, checksum } = await response.json()
    if (version !== 1 || typeof common !== 'string' || !pages) return
    const bytes = new TextEncoder().encode(JSON.stringify([common, pages]))
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    if (btoa(String.fromCharCode(...hash)) === checksum) return { common, pages }
  } catch {
    // A missing, stale or damaged hint file must not disable literal matching.
  }
}

// Pagefind decorates the shared fragment with the current query's excerpt
// and section links. Finish reading it before another query uses the same
// object. Different documents and languages still load in parallel.
async function readFragment(reads, entry) {
  const previous = reads.get(entry.id)
  const load = () => entry.data()
  const current = previous ? previous.then(load, load) : Promise.resolve(load())
  reads.set(entry.id, current)
  try {
    const result = await current
    return reads.get(entry.id) === current ? result : { ...result }
  } finally {
    if (reads.get(entry.id) === current) reads.delete(entry.id)
  }
}

// Keep the same fragment snapshot across successive literal searches in one index.
function loadRecord(entry, { fragmentCache, reads }) {
  if (!fragmentCache.has(entry)) {
    const loaded = readFragment(reads, entry).then((data) => ({ entry, data }))
    fragmentCache.set(entry, loaded)
    loaded.catch(() => fragmentCache.delete(entry))
  }
  return fragmentCache.get(entry)
}

async function loadDocuments(index, term, original, unfiltered) {
  index.documents ??= index.api
    .search(null)
    .then(async ({ results }) => {
      // For broad native matches the hints can cost more than the remaining
      // fragments. Once loaded, the full set is cached for subsequent terms.
      const broad = unfiltered.results.length >= Math.max(1, Math.floor(results.length / 2))
      const hints = broad ? undefined : await (index.hints ??= loadHints(index.lang))
      return { results, hints }
    })
    .catch((error) => {
      index.documents = undefined
      throw error
    })
  const { results, hints } = await index.documents
  let candidates = results
  if (hints) {
    const native = new Set([...original.results, ...unfiltered.results].map((entry) => entry.id))
    const required = new Set(term.match(/\p{Script=Han}/gu))
    let previous
    for (const letter of term) {
      // Never join separate search words across whitespace or punctuation.
      if (previous && hints.common.includes(letter)) required.add(` ${previous}${letter} `)
      previous = hints.common.includes(letter) ? letter : undefined
    }
    const keys = [...required]
    candidates = results.filter(({ id }) => {
      const row = hints.pages[id]
      // Keep every native hit for ranking and filters. Unknown fragment IDs need a full read.
      return native.has(id) || typeof row !== 'string' || keys.every((key) => row.includes(key))
    })
  }
  const records = await Promise.all(candidates.map((entry) => loadRecord(entry, index)))
  // Finish warming the index after the current matches have their text.
  // A later query also waits for those chunks if the preload is still in flight.
  if (!index.warmed && index.api.preload && !globalThis.navigator?.connection?.saveData) {
    index.warmed = true
    void index.api.preload(term).catch(() => {})
  }
  return records
}

function countFilters(records) {
  const counts = {}
  for (const { data } of records) {
    for (const [key, values] of Object.entries(data.filters)) {
      counts[key] ??= {}
      for (const value of values) counts[key][value] = (counts[key][value] ?? 0) + 1
    }
  }
  return counts
}

function literalResult({ entry, data }, terms) {
  const content = data.content
  const lower = content.toLocaleLowerCase()
  const start = Math.max(0, Math.min(...terms.map((term) => lower.indexOf(term))) - 45)
  const excerpt = content.slice(start, start + 220)
  const pattern = new RegExp(
    `(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'giu'
  )
  const highlighted = excerpt
    .split(pattern)
    .map((part, i) => (i % 2 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)))
    .join('')
  return {
    ...entry,
    data: async () => ({
      ...data,
      excerpt: highlighted,
      plain_excerpt: excerpt,
      sub_results: [
        {
          url: data.meta.url || data.url,
          title: data.meta.title,
          excerpt: highlighted,
          locations: []
        }
      ]
    })
  }
}

// Pagefind's index and the browser can disagree on Chinese word boundaries.
// Reuse its compressed fragments for literal matches, loaded only for Chinese queries.
async function searchCurrent(index, term, options = {}) {
  const current = generation
  const original = await index.api.search(term, options)
  if (current !== generation || !term || !/\p{Script=Han}/u.test(term)) return original
  const hasFilters = Object.keys(options.filters ?? {}).length > 0
  const unfiltered = hasFilters
    ? await index.api.search(term, { ...options, filters: {} })
    : original
  const records = await loadDocuments(index, term, original, unfiltered)
  const query = term.trim().toLocaleLowerCase()
  const terms = /^".+"$/.test(query) ? [query.slice(1, -1)] : query.split(/\s+/)
  const matches = records.filter(({ data }) =>
    terms.every((word) => data.content.toLocaleLowerCase().includes(word))
  )
  const allIds = new Set([
    ...unfiltered.results.map((r) => r.id),
    ...matches.map((r) => r.entry.id)
  ])
  const allowed = hasFilters
    ? new Set((await index.api.search(null, options)).results.map((r) => r.id))
    : allIds
  const results = new Map(original.results.map((entry) => [entry.id, entry]))
  for (const record of matches) {
    if (allowed.has(record.entry.id) && !results.has(record.entry.id)) {
      results.set(record.entry.id, literalResult(record, terms))
    }
  }
  const titleMatches = new Set(
    records
      .filter(({ data }) =>
        terms.every((word) => (data.meta.title ?? '').toLocaleLowerCase().includes(word))
      )
      .map(({ entry }) => entry.id)
  )
  return {
    ...original,
    results: [...results.values()].sort(
      (a, b) => Number(titleMatches.has(b.id)) - Number(titleMatches.has(a.id))
    ),
    unfilteredResultCount: allIds.size,
    filters: countFilters(records.filter(({ entry }) => results.has(entry.id))),
    totalFilters: countFilters(records.filter(({ entry }) => allIds.has(entry.id)))
  }
}

const empty = () => ({ results: [], unfilteredResultCount: 0, filters: {}, totalFilters: {} })
const unavailable = () => ({
  url: '#',
  meta: { title: '' },
  content: '',
  excerpt: '',
  sub_results: [],
  anchors: [],
  filters: {},
  word_count: 0
})

export async function search(term, options = {}) {
  const scope = session()
  const revision = ++scope.revision
  const current = generation
  const active = () => current === generation && scope.revision === revision
  let reads
  const run = () =>
    withIndex(async (index) => {
      reads = index.reads
      // Overlap the optional hints with Pagefind after the UI debounce. Short
      // terms often match so many pages that we can skip the hints entirely.
      if (!index.documents && /\p{Script=Han}{3}/u.test(term))
        index.hints ??= loadHints(index.lang)
      if (scope.onSearchError) await loadFilters(index)
      return searchCurrent(index, term, options)
    }, scope)

  // A page can render several result fragments in parallel. All failures
  // share one retry, including failures after the result list was returned.
  let recovery
  const recover = () => {
    if (!active() || scope.lang !== language()) return
    return (recovery ??= discard(scope).then(() => (active() ? run() : undefined)))
  }
  let failed = false
  const fail = (error) => {
    if (!active() || failed) return
    if (!scope.onSearchError) throw error
    failed = true
    // A manual retry must not spend its first attempt waiting for a known
    // broken index. Several parallel fragments may report the same outage.
    void discard(scope)
    scope.onSearchError(term)
  }

  let result
  try {
    result = await run().catch(recover)
  } catch (error) {
    fail(error)
    return empty()
  }
  if (!result || current !== generation) return empty()
  const retried = !!recovery
  return {
    ...result,
    results: result.results.map((entry) => ({
      ...entry,
      data: async () => {
        if (current !== generation) return unavailable()
        try {
          return await track(readFragment(reads, entry))
        } catch (error) {
          if (!retried) {
            try {
              const fresh = await recover()
              const match = fresh?.results.find((row) => row.id === entry.id)
              if (match) return await track(readFragment(reads, match))
            } catch (retryError) {
              error = retryError
            }
          }
          fail(error)
          return unavailable()
        }
      }
    }))
  }
}
