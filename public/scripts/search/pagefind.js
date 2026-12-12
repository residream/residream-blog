import { createInstance } from '../../pagefind/pagefind.js'

export { createInstance }

// Pagefind selects a language when the instance is created. Keep its index,
// literal search hints and fragment cache together for the lifetime of this page.
const sessions = new Map()
let generation = 0
const pending = new Set()

const language = () => document.documentElement.lang.toLowerCase()
const primary = language()

function session() {
  const lang = language()
  if (!sessions.has(lang)) sessions.set(lang, { lang, fragmentCache: new WeakMap() })
  return sessions.get(lang)
}

async function withIndex(run) {
  const index = session()
  if (!index.api) {
    // Instances from one Pagefind module share a worker. Isolate the second
    // language's WASM state, loading that module only when it is first used.
    const create =
      index.lang === primary
        ? createInstance
        : (await import('../../pagefind/pagefind.js?alternate')).createInstance
    if (index.lang !== language() || sessions.get(index.lang) !== index) return
    index.api ??= create(index.options)
  }
  return track(run(index))
}

function track(promise) {
  pending.add(promise)
  const cleanup = () => pending.delete(promise)
  promise.then(cleanup, cleanup)
  return promise
}

export async function destroy() {
  generation++
  const previous = [...sessions.values()]
  sessions.clear()
  await Promise.allSettled([...pending])
  await Promise.all(previous.map(({ api }) => api?.destroy()))
}

export async function options(value) {
  const index = session()
  if (index.api) return track(index.api.options(value))
  index.options = value
}

export const init = () => withIndex(({ api }) => api.init())
export const filters = async () => (await withIndex(({ api }) => api.filters())) ?? {}
export const mergeIndex = (...args) => withIndex(({ api }) => api.mergeIndex(...args))
export const debouncedSearch = (...args) => withIndex(({ api }) => api.debouncedSearch(...args))

// The UI doesn't await speculative requests. Let search report any actual failure.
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

// Keep the same fragment snapshot across successive literal searches in one index.
function loadRecord(entry, fragmentCache) {
  if (!fragmentCache.has(entry)) {
    const loaded = entry.data().then((data) => ({ entry, data }))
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
      return { results, hints: broad ? undefined : await loadHints(index.lang) }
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
  return Promise.all(candidates.map((entry) => loadRecord(entry, index.fragmentCache)))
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
  try {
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
  } catch (error) {
    console.warn('Chinese search fallback unavailable:', error)
    return original
  }
}

export async function search(term, options = {}) {
  const current = generation
  const result = await withIndex((index) => searchCurrent(index, term, options))
  if (!result || current !== generation)
    return { results: [], unfilteredResultCount: 0, filters: {}, totalFilters: {} }
  return {
    ...result,
    results: result.results.map((entry) => ({
      ...entry,
      data: () => {
        // A destroyed UI may finish rendering an old result after the locale changes.
        if (current !== generation)
          return Promise.resolve({
            url: '#',
            meta: { title: '' },
            content: '',
            excerpt: '',
            sub_results: [],
            anchors: [],
            filters: {},
            word_count: 0
          })
        return track(entry.data())
      }
    }))
  }
}
