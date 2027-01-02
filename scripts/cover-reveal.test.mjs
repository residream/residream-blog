import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/scripts/cover-reveal.js', import.meta.url), 'utf8')

// Drive the real inline script with a manual clock. Network completion and display order differ.
function setup({ reduce = false, warm = [], kind = 'list', entrance, getY = () => 0 } = {}) {
  const drawn = []
  const durations = []
  const timers = new Map()
  const events = new Map()
  let now = 100,
    count = 0,
    notify
  const images = Array.from({ length: 4 }, (_, index) => {
    const handlers = new Map()
    const card = {
      dataset: { cover: kind },
      style: { getPropertyValue: () => 'url(preview)', setProperty() {} },
      closest: () => entrance
    }
    return {
      complete: warm.includes(index),
      naturalWidth: warm.includes(index) ? 540 : 0,
      classList: { contains: (name) => name === 'zoomable' && kind === 'inline' },
      parentElement: card,
      loading: index < 2 ? 'eager' : 'lazy',
      style: {},
      addEventListener: (k, f) => handlers.set(k, f),
      removeEventListener: (k) => handlers.delete(k),
      animate: (frames, { duration }) => {
        assert.ok(frames.every((frame) => Object.keys(frame).every((key) => key === 'opacity')))
        durations.push(duration)
        drawn.push(index)
      },
      decode: async () => {},
      async end(ok = true) {
        this.complete = true
        this.naturalWidth = ok ? 540 : 0
        await handlers.get(ok ? 'load' : 'error')?.()
      }
    }
  })
  class Observer {
    constructor(fn) {
      notify = fn
    }
    observe() {}
    unobserve() {}
  }
  runInNewContext(source, {
    window: {
      IntersectionObserver: Observer,
      addEventListener: (name, fn) => events.set(name, fn)
    },
    document: { querySelectorAll: () => images },
    IntersectionObserver: Observer,
    getComputedStyle: (element) => element,
    clearTimeout: (key) => timers.delete(key),
    setTimeout: (fn, delay) => {
      timers.set(++count, { fn, at: now + delay })
      return count
    },
    matchMedia: () => ({ matches: reduce }),
    get scrollY() {
      return getY()
    },
    performance: { now: () => now }
  })
  const advance = (ms) => {
    const end = now + ms
    while (timers.size) {
      const [key, next] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
      if (next.at > end) break
      timers.delete(key)
      now = next.at
      next.fn()
    }
    now = end
  }
  const view = (...visible) =>
    notify(
      images.map(({ parentElement: target }, i) => ({
        target,
        isIntersecting: visible.includes(i)
      }))
    )
  const states = () => images.map((i) => i.parentElement.dataset.coverState)
  return { images, drawn, view, advance, states, events, durations }
}

test('visible cards appear in reading order when the downloads finish in reverse', async () => {
  const { images, drawn, view, advance } = setup()
  view(0, 1, 2, 3)
  for (const i of [3, 2, 1]) await images[i].end()
  advance(120)
  assert.deepEqual(drawn, [])
  await images[0].end()
  assert.deepEqual(drawn, [0, 1, 2, 3])
})

test('fast images join the page entrance with no wait or second fade', async () => {
  const { images, drawn, states, view } = setup({ entrance: { opacity: '0.92' } })
  view(0, 1, 2, 3)
  for (const index of [3, 1, 2, 0]) await images[index].end()
  assert.ok(states().every((x) => !x))
  assert.deepEqual(drawn, [])
})

test('ready siblings start a single batch once the entrance is over', async () => {
  const { images, drawn, view, states } = setup({ entrance: { opacity: '1' } })
  view(0, 1, 2, 3)
  for (const index of [2, 3, 1]) await images[index].end()
  assert.deepEqual(drawn, [])
  await images[0].end()
  assert.deepEqual(drawn, [0, 1, 2, 3])
  assert.ok(states().every((x) => !x))
})

test('ready siblings share one scroll read and the same transition', async () => {
  for (const y of [0, 600]) {
    let reads = 0
    const { images, view, durations } = setup({
      getY: () => {
        reads++
        return y
      }
    })
    view(0, 1, 2)
    await images[2].end()
    await images[1].end()
    assert.equal(reads, 0)
    await images[0].end()
    assert.equal(reads, 1)
    assert.deepEqual(durations, Array(3).fill(y ? 120 : 180))
  }
})

test('a previous screen cannot hold up a newly visible image', async () => {
  const { images, drawn, view, states } = setup()
  view(0, 1)
  await images[3].end()
  view(3)
  assert.equal(states()[3], undefined)
  assert.equal(images[3].style.clipPath, '')
  assert.ok(!drawn.includes(0))
})

test('failed cover leaves its preview, releases the next and supports a later load', async () => {
  const { images, states, view, advance } = setup()
  view(0, 1)
  await images[1].end()
  await images[0].end(false)
  advance(120)
  assert.deepEqual(states().slice(0, 2), ['fallback', undefined])
  await images[0].end()
  assert.equal(states()[0], undefined)
})

test('illustration errors restore alt text and release the next loaded figure', async () => {
  const { images, states, view, drawn } = setup({ kind: 'inline' })
  view(0, 1)
  await images[1].end()
  assert.deepEqual(states().slice(0, 2), ['inline', 'inline'])
  await images[0].end(false)
  assert.deepEqual(states().slice(0, 2), [undefined, undefined])
  assert.deepEqual(drawn, [])
})

test('a failed picture waits for its original and never retries that original', async () => {
  for (const success of [true, false]) {
    const { images, view, states } = setup({ kind: 'inline' })
    view(0, 1)
    const card = images[0].parentElement
    let removed = 0
    card.tagName = 'PICTURE'
    card.querySelector = () => (removed ? null : { remove: () => removed++ })
    images[0].currentSrc = 'variant.webp'
    images[0].src = 'original.webp'
    await images[1].end()
    await images[0].end(false)
    assert.equal(removed, 1)
    assert.deepEqual(states().slice(0, 2), ['inline', 'inline'])
    images[0].currentSrc = images[0].src
    await images[0].end(success)
    assert.equal(removed, 1)
    assert.deepEqual(states().slice(0, 2), [undefined, undefined])
  }
})

test('a hung request cannot hold ready images indefinitely', async () => {
  const { images, states, view, advance } = setup()
  view(0, 1)
  await images[1].end()
  advance(800)
  assert.equal(states()[1], undefined)
})

test('a cached second cover waits for the first without restarting its download', async () => {
  const { images, view, drawn, advance } = setup({ warm: [1] })
  view(0, 1)
  await Promise.resolve()
  advance(60)
  assert.deepEqual(drawn, [])
  await images[0].end()
  advance(50)
  assert.deepEqual(drawn, [0, 1])
})

test('printing immediately reveals ready cards and frees lazy slots', async () => {
  const { images, view, states, events, drawn } = setup()
  view(0, 1)
  await images[1].end()
  assert.equal(states()[1], 'pending')
  events.get('beforeprint')()
  assert.equal(states()[1], undefined)
  assert.equal(images[3].style.clipPath, '')
  assert.deepEqual(drawn, [])
})

test('the oldest ready cover sets the deadline for every visible sibling', async () => {
  const { images, drawn, view, advance } = setup()
  view(0, 1, 2, 3)
  await images[3].end()
  advance(230)
  await images[2].end()
  advance(200)
  await images[1].end()
  advance(369)
  assert.deepEqual(drawn, [])
  advance(1)
  assert.deepEqual(drawn, [1, 2, 3])
  await images[0].end()
  advance(60)
  assert.deepEqual(drawn, [1, 2, 3, 0])
})

test('cached covers do not animate in either motion setting', () => {
  for (const reduce of [false, true]) {
    const warm = setup({ reduce, warm: [0, 1, 2, 3] })
    assert.deepEqual(warm.drawn, [])
    assert.ok(warm.states().every((x) => !x))
  }
})

test('reduced motion blends late covers briefly in reading order', async () => {
  const { images, states, view, drawn, advance, durations } = setup({ reduce: true })
  view(0, 1, 2, 3)
  for (const i of [1, 0, 2, 3]) await images[i].end()
  advance(300)
  assert.ok(states().every((x) => !x))
  assert.deepEqual(drawn, [0, 1, 2, 3])
  assert.deepEqual(durations, [100, 100, 100, 100])
})

test('reduced motion skips a second fade during the page entrance', async () => {
  const { images, view, drawn } = setup({ reduce: true, entrance: { opacity: '0.7' } })
  view(0, 1)
  await images[0].end()
  await images[1].end()
  assert.deepEqual(drawn, [])
})
