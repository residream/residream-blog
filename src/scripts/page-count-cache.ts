type SavedCount = { value: number; at: number }
const cacheKey = 'residream:page-counts:v1'
const maxAge = 7 * 24 * 60 * 60 * 1000
const limit = 100

export function readCounts() {
  const counts = new Map<string, SavedCount>()
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(cacheKey) || '[]')
    if (!Array.isArray(entries)) return counts
    const now = Date.now()
    for (const entry of entries.slice(-limit)) {
      if (!Array.isArray(entry) || entry.length !== 2) continue
      const [key, saved] = entry
      if (
        typeof key === 'string' &&
        /^(views|comments):\//.test(key) &&
        saved &&
        Number.isSafeInteger(saved.value) &&
        saved.value >= 0 &&
        Number.isFinite(saved.at) &&
        now >= saved.at &&
        now - saved.at < maxAge
      )
        counts.set(key, saved)
    }
  } catch {
    // Browser storage is optional. The live count is displayed independently.
  }
  return counts
}

export async function saveCount(key: string, value: number, requestedAt: number) {
  const merge = () => {
    // Another tab may have finished a newer request or saved a different path.
    const age = Date.now() - requestedAt
    if (!Number.isFinite(age) || age < 0 || age >= maxAge) return
    const counts = readCounts()
    if ((counts.get(key)?.at ?? 0) > requestedAt) return
    counts.delete(key)
    counts.set(key, { value, at: requestedAt })
    while (counts.size > limit) counts.delete(counts.keys().next().value!)
    try {
      localStorage.setItem(cacheKey, JSON.stringify([...counts]))
    } catch {
      // A full or disabled cache must not retry the increment.
    }
  }
  // Serialize only the local read/modify/write, never a network request.
  try {
    if (navigator.locks) {
      await navigator.locks.request(cacheKey, merge)
      return
    }
  } catch {
    // Some restricted contexts deny access to Web Locks.
  }
  merge()
}
