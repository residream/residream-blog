import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const read = (file) =>
  stripTypeScriptTypes(
    readFileSync(new URL('../src/scripts/' + file + '.ts', import.meta.url), 'utf8')
  )
const links = read('link-prefetch').replaceAll('export function ', 'function ')
const warm = read('warm-styles').replace(/^import .*$/m, '')
const post = ['/_astro/post.css', '/_astro/shared.css']

function setup({ pathname = '/', desktop = true, downlink = 2, ...options } = {}) {
  const requests = []
  const idle = []
  const connection = { effectiveType: '4g', downlink, saveData: false, ...options }
  let intersect, load
  const document = {
    hidden: false,
    addEventListener() {},
    createElement: () => ({ relList: { supports: () => options.prefetch ?? true } }),
    head: { append: (link) => requests.push([link.rel, link.as, link.href]) },
    querySelector: () => ({ parentElement: {} }),
    querySelectorAll: (query) =>
      query.startsWith('meta')
        ? [
            { name: 'rd-css-post', content: post.join(' ') },
            { name: 'rd-css-page', content: post[1] }
          ]
        : []
  }
  const env = {
    document,
    location: { pathname },
    navigator: { onLine: true, connection },
    matchMedia: (query) => ({ matches: query.includes('fine') === desktop }),
    HTMLScriptElement: { supports: () => options.speculation ?? true },
    requestIdleCallback: (fn) => idle.push(fn),
    addEventListener: (name, fn) => {
      if (name === 'load') load = fn
    },
    IntersectionObserver: class {
      constructor(fn) {
        intersect = (isIntersecting) => fn([{ isIntersecting }])
      }
      observe() {}
      disconnect() {
        intersect = undefined
      }
    }
  }
  runInNewContext(links + '\n;(() => {\n' + warm + '\n})()', { ...env, window: env })
  return {
    requests,
    connection,
    document,
    show: (visible = true) => intersect?.(visible),
    load: () => load?.(),
    flush: () => idle.splice(0).forEach((fn) => fn())
  }
}

test('visible home posts warm styles at idle without waiting for images or fetching articles', () => {
  for (const pathname of ['/', '/en', '/en/']) {
    const f = setup({ pathname, speculation: pathname !== '/en' })
    f.show(false)
    f.flush()
    assert.deepEqual(f.requests, [])
    f.show()
    assert.deepEqual(f.requests, [])
    f.flush()
    assert.deepEqual(
      f.requests,
      post.map((file) => ['prefetch', 'style', file])
    )
  }
})

test('a fast connection requests the shared sheet only once, in either order', () => {
  for (const first of ['show', 'load']) {
    const f = setup({ downlink: 10 })
    f[first]()
    f.flush()
    f[first === 'load' ? 'show' : 'load']()
    f.flush()
    assert.deepEqual(f.requests.map((r) => r[2]).sort(), post)
  }
})

test('post warming respects scope, connection and visibility at idle', () => {
  for (const options of [
    { pathname: '/blog' },
    { prefetch: false },
    { pathname: '/en/links' },
    { desktop: false },
    { effectiveType: '3g' },
    { saveData: true }
  ]) {
    const f = setup(options)
    f.show()
    f.load()
    f.flush()
    assert.deepEqual(f.requests, [])
  }
  for (const change of [(f) => (f.document.hidden = true), (f) => (f.connection.saveData = true)]) {
    const f = setup()
    f.show()
    change(f)
    f.flush()
    assert.deepEqual(f.requests, [])
  }
  const fastTouch = setup({ desktop: false, downlink: 10 })
  fastTouch.show()
  fastTouch.flush()
  assert.equal(fastTouch.requests.length, 2)
})
