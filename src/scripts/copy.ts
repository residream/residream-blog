import { showToast } from 'astro-pure/utils'

const selector = 'button#copy-link, button.copy[data-code], button[data-copy-text]'
let revision = 0
let marked: HTMLButtonElement | undefined
let timer: number | undefined

function reset() {
  revision++
  window.clearTimeout(timer)
  marked?.classList.remove('copied')
  marked = undefined
}

// A pointer click should not discard a selection the reader can still copy manually.
document.addEventListener('mousedown', (event) => {
  if (
    event.button === 0 &&
    event.target instanceof Element &&
    event.target.closest(selector) &&
    window.getSelection()?.isCollapsed === false
  )
    event.preventDefault()
})

document.addEventListener('click', async (event) => {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest<HTMLButtonElement>(selector)
  if (!button) return

  reset()
  const current = revision
  const english = document.documentElement.lang === 'en'
  const text = button.dataset.code ?? button.dataset.copyText ?? window.location.href
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    if (current === revision && button.isConnected)
      showToast({
        message: english ? 'Copy failed. Please copy manually.' : '复制失败，请手动复制。'
      })
    return
  }

  // The reader may have clicked another button or switched languages while waiting.
  if (current !== revision || !button.isConnected) return
  if (button.dataset.code !== undefined) {
    marked = button
    button.classList.add('copied')
    timer = window.setTimeout(reset, Number(button.dataset.copyMs) || 2000)
  } else if (button.id === 'copy-link') {
    showToast({ message: english ? 'Link copied!' : '链接已复制' })
  } else {
    showToast({ message: english ? 'Copied!' : '已复制' })
  }
})

document.addEventListener('rd:before-language-change', reset)
window.addEventListener('pagehide', reset)
