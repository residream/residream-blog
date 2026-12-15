import { setNumber } from './number-transition'
import { readCounts, saveCount } from './page-count-cache'

const observers = new Map<HTMLElement, MutationObserver>()

function initialize() {
  const counts = readCounts()
  for (const [element, observer] of observers) {
    if (element.isConnected) continue
    observer.disconnect()
    observers.delete(element)
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-page-count]')) {
    if (observers.has(element)) continue
    const source = element.querySelector<HTMLElement>('[data-count-source]')
    const display = element.querySelector<HTMLElement>('[data-count-value]')
    if (!source || !display || !source.dataset.path) continue
    const key = `${element.dataset.pageCount}:${source.dataset.path}`
    const saved = counts.get(key)
    if (saved) setNumber(display, saved.value, false)

    // Observe only Waline's result, never the animated text or the rest of the page.
    const receive = () => {
      const text = source.textContent?.trim() ?? ''
      if (!/^\d+$/.test(text)) return
      const value = Number(text)
      if (!Number.isSafeInteger(value)) return
      setNumber(display, value)
      void saveCount(key, value, Number(source.dataset.countRequestedAt) || Date.now())
    }
    const observer = new MutationObserver(receive)
    observer.observe(source, { childList: true, characterData: true, subtree: true })
    observers.set(element, observer)
    receive()
  }
}

document.addEventListener('rd:language-change', initialize)
initialize()
