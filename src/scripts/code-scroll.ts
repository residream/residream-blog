// A wide code sample can capture a diagonal flick. Keep vertical scrolling
// native, including momentum, and return the sample when the gesture ends.
let frame = 0
let until = 0
let lastVertical = -Infinity
let pinned: HTMLElement | null = null
let handoff: { pre: HTMLElement; left: number } | undefined

function release() {
  lastVertical = -Infinity
  if (!frame) return
  cancelAnimationFrame(frame)
  frame = 0
  if (pinned) {
    pinned.classList.remove('code-page-scroll')
    pinned.style.removeProperty('--code-offset')
    pinned.style.removeProperty('--code-bar')
    pinned = null
  }
  document.body.removeAttribute('data-code-scroll-y')
}

function check(time: number) {
  if (time >= until) release()
  else frame = requestAnimationFrame(check)
}

function reset() {
  handoff = undefined
  release()
}

function resumeLine(event: WheelEvent, target: Element) {
  const pre = target.closest('#content .astro-code:not(.collapsed)')?.querySelector('pre')
  if (!pre) return
  const underPointer = () => pre.contains(document.elementFromPoint(event.clientX, event.clientY))
  // Some engines keep delivering the turn to the wrapper even after its
  // child is available again. The wrapper cannot scroll the code itself.
  if (target === pre.parentElement) {
    if (underPointer()) {
      pre.scrollBy({ left: event.deltaX, behavior: 'instant' })
      if (handoff?.pre === pre) handoff.left = pre.scrollLeft
    }
    return
  }
  // Firefox may keep a whole sideways turn on the page after the fingers
  // pause. Let native scrolling take over as soon as the column moves.
  const turn = handoff
  if (!turn || turn.pre !== pre || performance.now() > until + 1800) return
  const recover = () => {
    if (turn !== handoff) return
    if (frame || event.defaultPrevented || pre.scrollLeft !== turn.left || !underPointer()) {
      handoff = undefined
      return
    }
    pre.scrollBy({ left: event.deltaX, behavior: 'instant' })
    turn.left = pre.scrollLeft
  }
  // A compositor scroll can reach the main thread one frame after the wheel.
  requestAnimationFrame(() => requestAnimationFrame(recover))
}

function followPage(event: WheelEvent) {
  const { deltaX, deltaY, target } = event
  if (
    event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
    event.shiftKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.buttons ||
    event.defaultPrevented ||
    !(target instanceof Element)
  ) {
    reset()
    return
  }
  if (!deltaY || Math.abs(deltaY) < 2 * Math.abs(deltaX)) {
    release()
    if (event.isTrusted && Math.abs(deltaX) > Math.abs(deltaY)) resumeLine(event, target)
    return
  }
  // Two nearby vertical samples distinguish a flick from an isolated nudge
  // while reading a line horizontally.
  const continuing = event.timeStamp - lastVertical < 34
  lastVertical = event.timeStamp
  if (!frame) {
    if (!deltaX || !target.closest('#content')?.querySelector('.astro-code')) return
    const pre = target.closest<HTMLElement>('.astro-code:not(.collapsed) > pre')
    if (pre) {
      if (!continuing) return
      // A browser can keep sending a gesture to its initial scroller. Temporarily
      // clip it without moving the text, the line numbers or the next paragraph.
      pinned = pre
      const left = pinned.scrollLeft
      handoff = { pre, left }
      const bar = pinned.offsetHeight - pinned.clientHeight
      pinned.style.setProperty('--code-offset', left + 'px')
      pinned.style.setProperty('--code-bar', bar + 'px')
      pinned.classList.add('code-page-scroll')
    }
    document.body.setAttribute('data-code-scroll-y', '')
    frame = requestAnimationFrame(check)
  }
  // A flick crossing several samples can outlast a slow frame. Restore an
  // already pinned line sooner so an immediate turn can scroll it sideways.
  until = performance.now() + (pinned ? 22 : 52)
}

document.addEventListener('rd:before-language-change', reset)
window.addEventListener('wheel', followPage, { passive: true })
for (const event of ['pointerdown', 'keydown', 'pagehide', 'blur']) {
  window.addEventListener(event, reset, { capture: true, passive: true })
}
window.addEventListener('pointermove', (event) => {
  if (event.movementX || event.movementY) reset()
})
