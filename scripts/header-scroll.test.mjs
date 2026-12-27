import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const script = readFileSync(new URL('../packages/site-ui/client.js', import.meta.url), 'utf8')

// Feed scroll positions to the actual header with a deterministic timer.
function setup() {
  const timeouts = new Map()
  let now = 0
  let siteHeader
  class Element {
    constructor(tag) {
      this.tag = tag
    }
    closest(selector) {
      return selector.split(',').some((name) => name.trim() === this.tag) ? this : null
    }
  }
  class Header extends EventTarget {
    dataset = {}
    classList = {
      toggle(name, active) {
        if (name === 'not-top') siteHeader.compact = active
      }
    }
  }
  const window = new EventTarget()
  window.scrollY = 0
  runInNewContext(script, {
    window,
    document: new EventTarget(),
    HTMLElement: Header,
    Element,
    Event,
    AbortController,
    customElements: {
      get: () => undefined,
      define: (_, Element) => {
        siteHeader = new Element()
      }
    },
    performance: { now: () => now },
    setTimeout(fn, delay) {
      timeouts.set(fn, now + delay)
      return fn
    },
    clearTimeout(fn) {
      timeouts.delete(fn)
    }
  })
  siteHeader.connectedCallback()
  function advance(ms) {
    const limit = now + ms
    while (timeouts.size) {
      const [fn, target] = [...timeouts].sort((a, b) => a[1] - b[1])[0]
      if (target > limit) break
      timeouts.delete(fn)
      now = target
      fn()
    }
    now = limit
  }
  function move(y, ms = 32, type = 'scroll') {
    advance(ms)
    window.scrollY = y
    window.dispatchEvent(new Event(type))
  }
  const state = () => [siteHeader.dataset.show === 'true', siteHeader.compact]
  function press(tag = 'a', button = 0, isPrimary = true) {
    const event = new Event('pointerdown', { cancelable: true })
    Object.defineProperty(event, 'target', { value: new Element(tag) })
    siteHeader.dispatchEvent(Object.assign(event, { button, isPrimary }))
    assert.equal(event.defaultPrevented, false)
  }
  function release(name = 'pointerup') {
    const target = name === 'pointerleave' ? siteHeader : window
    target.dispatchEvent(new Event(name))
  }
  return { move, advance, state, timeouts, siteHeader, press, release }
}

test('normal upward motion and a single quick return reveal the header immediately', () => {
  const { move, state } = setup()
  move(22)
  assert.deepEqual(state(), [true, true])
  move(410)
  assert.deepEqual(state(), [false, true])
  move(0, 72)
  assert.deepEqual(state(), [true, false])
  move(-15)
  move(0)
  assert.deepEqual(state(), [true, false])
  move(830, 960)
  move(828, 510)
  assert.deepEqual(state(), [true, true])
})

function reverse() {
  const ui = setup()
  for (const y of [560, 300, 820, 570, 164, 0]) ui.move(y, 48)
  return ui
}

test('a rapid reversal holds the compact state, then applies the last position once', () => {
  const { move, state, advance, timeouts } = reverse()
  assert.deepEqual(state(), [false, true])
  assert.equal(timeouts.size, 1)
  move(440)
  move(0)
  advance(105)
  assert.deepEqual(state(), [false, true])
  advance(65)
  assert.deepEqual(state(), [true, false])
  assert.equal(timeouts.size, 0)
})

test('another downward stroke supersedes a deferred reveal', () => {
  const { move, state, advance } = reverse()
  move(500)
  advance(520)
  assert.deepEqual(state(), [false, true])
  move(498)
  assert.deepEqual(state(), [true, true])
})

test('a click holds the current geometry even when scrolling starts after pointerdown', () => {
  const { move, state, press, release } = setup()
  move(80)
  press()
  move(0)
  assert.deepEqual(state(), [true, true])
  release()
  assert.deepEqual(state(), [true, false])
  press('button')
  move(515, 610)
  assert.deepEqual(state(), [true, false])
  release()
  assert.deepEqual(state(), [false, true])
})

test('a pending reveal stays parked until the user finishes pressing', () => {
  const { advance, state, press, release } = reverse()
  press()
  advance(300)
  assert.deepEqual(state(), [false, true])
  release()
  assert.deepEqual(state(), [true, false])
})

test('only primary presses on links and buttons hold the header', () => {
  const { press, siteHeader } = setup()
  press('div')
  press('a', 2)
  press('button', 0, false)
  assert.equal(siteHeader.dataset.navPressed, undefined)
  press('button')
  assert.equal(siteHeader.dataset.navPressed, 'true')
})

test('a held link resumes after cancellation, leaving, or remounting', () => {
  for (const name of [
    'pointercancel',
    'pointerleave',
    'dragstart',
    'blur',
    'pagehide',
    'disconnect'
  ]) {
    const { move, press, release, siteHeader, state } = setup()
    press()
    move(502)
    assert.deepEqual(state(), [true, false], name)
    if (name === 'disconnect') {
      siteHeader.disconnectedCallback()
      siteHeader.connectedCallback()
      move(620)
    } else release(name)
    assert.equal(siteHeader.dataset.navPressed, undefined, name)
    assert.deepEqual(state(), [false, true], name)
    press()
    move(0)
    assert.deepEqual(state(), [false, true], name)
    release()
    assert.deepEqual(state(), [true, false], name)
  }
})

test('only moving geometry pauses at the current time and resumes once', () => {
  const { press, release, siteHeader } = setup()
  const stopped = []
  const resumed = []
  const animation = (transitionProperty, playState = 'running') => ({
    transitionProperty,
    playState,
    currentTime: 12,
    pause() {
      stopped.push(transitionProperty)
      this.playState = 'paused'
      this.currentTime = 27
    },
    play() {
      resumed.push(transitionProperty)
      this.playState = 'running'
    }
  })
  const properties = [
    'margin-inline-start',
    'padding-right',
    'column-gap',
    'transform',
    '--rd-header-visibility'
  ]
  const moving = properties.map((name) => animation(name))
  siteHeader.getAnimations = ({ subtree }) => {
    assert.equal(subtree, true)
    return [
      ...moving,
      animation('color'),
      animation('transform', 'paused'),
      { playState: 'running' }
    ]
  }
  press()
  press()
  assert.deepEqual(stopped, properties)
  assert.ok(moving.every((effect) => effect.currentTime === 12))
  release('blur')
  release()
  assert.deepEqual(resumed, properties)
})

test('restored reading position or disconnection cancels pending work', () => {
  const { move, state, advance, timeouts } = reverse()
  move(714, 23, 'rd:scroll-restored')
  assert.equal(timeouts.size, 0)
  assert.deepEqual(state(), [true, true])
  advance(580)
  assert.deepEqual(state(), [true, true])
  const other = reverse()
  other.siteHeader.disconnectedCallback()
  assert.equal(other.timeouts.size, 0)
})
