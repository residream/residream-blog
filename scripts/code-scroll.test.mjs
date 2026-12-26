import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = stripTypeScriptTypes(
  readFileSync(new URL('../src/scripts/code-scroll.ts', import.meta.url), 'utf8')
)

function setup() {
  let time = 500
  let id = 0
  const frames = new Map()
  const events = new Map()
  const on = (name, callback) => events.set(name, callback)
  const attrs = new Set()
  class Element {
    closest(selector) {
      return selector.endsWith('> pre') ? pre : wrapper
    }
  }
  const wrapper = Object.assign(new Element(), { querySelector: () => pre })
  const line = new Element()
  const pre = {
    parentElement: wrapper,
    scrollLeft: 95,
    offsetHeight: 120,
    clientHeight: 115,
    classList: { add() {}, remove() {} },
    style: { setProperty() {}, removeProperty() {} },
    contains: (el) => el === line,
    scrollBy: ({ left }) => (pre.scrollLeft += left)
  }
  runInNewContext(source, {
    Element,
    WheelEvent: { DOM_DELTA_PIXEL: 0 },
    performance: { now: () => time },
    requestAnimationFrame(fn) {
      frames.set(++id, fn)
      return id
    },
    cancelAnimationFrame: (key) => frames.delete(key),
    window: { addEventListener: on },
    document: {
      addEventListener: on,
      elementFromPoint: () => line,
      body: { setAttribute: (k) => attrs.add(k), removeAttribute: (k) => attrs.delete(k) }
    }
  })
  return {
    pre,
    wheel(options = {}) {
      time += 10
      events.get('wheel')({
        isTrusted: true,
        timeStamp: time,
        target: line,
        deltaMode: 0,
        deltaX: 5,
        deltaY: 10,
        ...options
      })
      return attrs.has('data-code-scroll-y')
    },
    tick(ms) {
      time += ms
      for (const [key, fn] of Array.from(frames)) {
        frames.delete(key)
        fn(time)
      }
    },
    reset: () => events.get('rd:before-language-change')()
  }
}

test('only consecutive vertical pixel samples take a gesture from a code block', () => {
  const { wheel, tick } = setup()
  assert.equal(wheel(), false)
  assert.equal(wheel({ deltaY: -10 }), true)
  tick(160)
  assert.equal(wheel(), false)
  for (const change of [
    { deltaY: 9.9 },
    { shiftKey: true },
    { ctrlKey: true },
    { buttons: 1 },
    { deltaMode: 1 },
    { defaultPrevented: true }
  ]) {
    assert.equal(wheel(), true)
    assert.equal(wheel(change), false)
    assert.equal(wheel(), false)
  }
})

test('only recover a missed turn, never apply a native horizontal movement twice', () => {
  for (const action of ['native', 'missed', 'navigate']) {
    const { pre, wheel, tick, reset } = setup()
    wheel()
    assert.equal(wheel(), true)
    assert.equal(wheel({ deltaX: -30, deltaY: 1 }), false)
    if (action === 'native') pre.scrollLeft -= 30
    if (action === 'navigate') reset()
    tick(16)
    tick(16)
    assert.equal(pre.scrollLeft, action === 'navigate' ? 95 : 65)
  }
})

test('recover a delayed horizontal burst only until native scrolling resumes', () => {
  const { pre, wheel, tick } = setup()
  wheel()
  wheel()
  tick(900)
  const turn = () => wheel({ deltaX: -10, deltaY: 1 })
  turn()
  turn()
  tick(16)
  tick(16)
  assert.equal(pre.scrollLeft, 75)
  turn()
  tick(16)
  tick(16)
  assert.equal(pre.scrollLeft, 65)
  turn()
  tick(16)
  pre.scrollLeft -= 10
  tick(16)
  turn()
  tick(16)
  tick(16)
  assert.equal(pre.scrollLeft, 55)
})

test('a stale or cancelled turn does not scroll the line', () => {
  for (const action of ['expired', 'cancelled', 'moved']) {
    const { pre, wheel, tick } = setup()
    wheel()
    wheel()
    tick(action === 'expired' ? 2100 : 200)
    if (action === 'moved') pre.scrollLeft = 17
    wheel({ deltaX: 30, deltaY: 0, defaultPrevented: action === 'cancelled' })
    tick(16)
    tick(16)
    assert.equal(pre.scrollLeft, action === 'moved' ? 17 : 95)
  }
})

test('keep the new column when a turn starts on the wrapper and continues on a line', () => {
  const { pre, wheel, tick } = setup()
  wheel()
  wheel()
  wheel({ target: pre.parentElement, deltaX: -10, deltaY: 1 })
  assert.equal(pre.scrollLeft, 85)
  wheel({ deltaX: -10, deltaY: 1 })
  tick(16)
  tick(16)
  assert.equal(pre.scrollLeft, 75)
})
