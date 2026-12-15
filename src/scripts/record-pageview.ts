type PageviewOptions = {
  serverURL: string
  path: string
  selector?: string
}

// Waline's pageviewCount returns a cancel function, so callers cannot catch a failed increment.
export async function recordPageview({
  serverURL,
  path,
  selector = '.waline-pageview-count'
}: PageviewOptions) {
  if (!serverURL) return
  try {
    const targets = document.querySelectorAll<HTMLElement>(selector)
    if (!targets.length) return

    const base = serverURL.replace(/\/+$/, '')
    const lang = encodeURIComponent(navigator.language)
    const requestedAt = Date.now()
    const response = await fetch(`${base}/api/article?lang=${lang}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, type: 'time', action: 'inc' })
    })
    if (!response.ok) return
    const result = await response.json()
    if (result?.errno || !Array.isArray(result?.data)) return
    const count = result.data[0]?.time
    if (!Number.isSafeInteger(count) || count < 0) return

    for (const target of targets) {
      if (!target.isConnected || (target.dataset.path && target.dataset.path !== path)) continue
      target.dataset.countRequestedAt = String(requestedAt)
      target.textContent = String(count)
    }
  } catch {
    // The server may already have counted this visit. Keep the last value and never retry it.
  }
}
