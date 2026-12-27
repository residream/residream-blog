import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

const component = readFileSync(
  new URL('../src/components/site/ViewTransitions.astro', import.meta.url),
  'utf8'
)
const script = component.match(/<script is:inline>([\s\S]*?)<\/script>/)[1]

function start(activeViewTransition, type = 'navigate', animations = []) {
  const attrs = new Set()
  const listeners = {}
  runInNewContext(script, {
    document: {
      activeViewTransition,
      documentElement: {
        setAttribute: (name) => attrs.add(name),
        removeAttribute: (name) => attrs.delete(name)
      },
      querySelectorAll: () => [{ getAnimations: () => animations }]
    },
    performance: { getEntriesByType: () => [{ type }] },
    addEventListener: (name, fn) => (listeners[name] = fn)
  })
  return {
    arriving: () => attrs.has('data-page-arrival'),
    restoring: () => attrs.has('data-page-resume'),
    reveal: (viewTransition) => listeners.pagereveal({ viewTransition })
  }
}

test('suspend root scroll anchoring only for the entrance', () => {
  assert.match(component, /html\[data-page-arrival\]\s*\{\s*overflow-anchor:\s*none;/)
  assert.equal(start(null).arriving(), false)
})

test('canceling an incoming transition before pagereveal releases its scroll anchor', async () => {
  const { promise, reject } = Promise.withResolvers()
  const page = start({ ready: promise, finished: Promise.resolve() })
  assert.ok(page.arriving())
  reject(new DOMException('Page already revealed', 'InvalidStateError'))
  await tick()
  page.reveal(null)
  assert.ok(!page.arriving())
})

test('the entrance can finish after the transition, including a restored page', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const page = start(undefined, 'back_forward', [{ finished: promise }])
  assert.ok(page.restoring())
  page.reveal({ ready: Promise.resolve(), finished: Promise.resolve() })
  await tick()
  assert.ok(page.arriving())
  resolve()
  await tick()
  assert.ok(!page.arriving())
})

test('a previous transition cannot clear a newer arrival', async () => {
  const first = Promise.withResolvers()
  const last = Promise.withResolvers()
  const page = start({ ready: Promise.resolve(), finished: first.promise })
  page.reveal({ ready: Promise.resolve(), finished: last.promise })
  first.resolve()
  await tick()
  assert.ok(page.arriving())
  last.resolve()
  await tick()
  assert.ok(!page.arriving())
})
