import * as pagefind from '../../pagefind/pagefind.js'

export * from '../../pagefind/pagefind.js'

let documents
let fragmentCache = new WeakMap()
let disposal = Promise.resolve()
let generation = 0
const pending = new Set()

function track(promise) {
  pending.add(promise)
  const cleanup = () => pending.delete(promise)
  promise.then(cleanup, cleanup)
  return promise
}

// Pagefind UI tears down asynchronously; a new locale must wait for the old index.
export function destroy() {
  generation++
  documents = undefined
  fragmentCache = new WeakMap()
  const finishing = [...pending]
  disposal = disposal.then(async () => {
    await Promise.allSettled(finishing)
    await pagefind.destroy()
  })
  return disposal
}

export async function options(value) {
  await disposal
  return track(pagefind.options(value))
}

export async function filters() {
  await disposal
  return track(pagefind.filters())
}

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

async function loadHints() {
  try {
    const lang = document.documentElement.lang.toLowerCase()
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
function loadRecord(entry) {
  if (!fragmentCache.has(entry)) {
    const loaded = entry.data().then((data) => ({ entry, data }))
    fragmentCache.set(entry, loaded)
    loaded.catch(() => fragmentCache.delete(entry))
  }
  return fragmentCache.get(entry)
}

async function loadDocuments(term, original, unfiltered) {
  documents ??= pagefind
    .search(null)
    .then(async ({ results }) => {
      // For broad native matches the hints can cost more than the remaining
      // fragments. Once loaded, the full set is cached for subsequent terms.
      const broad = unfiltered.results.length >= Math.max(1, Math.floor(results.length / 2))
      return { results, hints: broad ? undefined : await loadHints() }
    })
    .catch((error) => {
      documents = undefined
      throw error
    })
  const { results, hints } = await documents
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
  return Promise.all(candidates.map(loadRecord))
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
async function searchCurrent(term, options = {}) {
  const original = await pagefind.search(term, options)
  if (!term || !/\p{Script=Han}/u.test(term)) return original
  try {
    const hasFilters = Object.keys(options.filters ?? {}).length > 0
    const unfiltered = hasFilters
      ? await pagefind.search(term, { ...options, filters: {} })
      : original
    const records = await loadDocuments(term, original, unfiltered)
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
      ? new Set((await pagefind.search(null, options)).results.map((r) => r.id))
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
  await disposal
  const current = generation
  const result = await track(searchCurrent(term, options))
  if (current !== generation)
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
