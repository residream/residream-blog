import assert from 'node:assert/strict'
import { test } from 'node:test'

import { recordPageview } from '../src/scripts/record-pageview.ts'

const page = { serverURL: 'https://counter.invalid/', path: '/projects' }

function fixture(t, respond, nodes) {
  const target = { isConnected: true, dataset: { path: page.path }, textContent: '38' }
  const requests = t.mock.method(globalThis, 'fetch', respond).mock
  // Only the hidden count source changes. The existing observer owns display and storage.
  const query = t.mock.fn(() => nodes ?? [target])
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { querySelectorAll: query }
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else delete globalThis.document
  })
  return { target, requests, query }
}

test('uses the existing Waline increment once and accepts zero', async (t) => {
  const { target, requests, query } = fixture(t, async () =>
    Response.json({ errno: 0, data: [{ time: 0 }] })
  )
  await recordPageview(page)
  assert.equal(query.mock.calls[0].arguments[0], '.waline-pageview-count')
  assert.equal(target.textContent, '0')
  assert.equal(requests.calls.length, 1)
  const [url, options] = requests.calls[0].arguments
  assert.equal(
    url,
    'https://counter.invalid/api/article?lang=' + encodeURIComponent(navigator.language)
  )
  assert.equal(options.method, 'POST')
  assert.equal(options.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(options.body), { path: '/projects', type: 'time', action: 'inc' })
})

test('does not submit without a server or a counter', async (t) => {
  const { requests } = fixture(t, async () => Response.json({}), [])
  await recordPageview({ ...page, serverURL: '' })
  await recordPageview(page)
  assert.equal(requests.calls.length, 0)
})

test('ignores stale nodes and updates only the matching counter', async (t) => {
  const node = () => ({ isConnected: true, dataset: { path: page.path }, textContent: '5' })
  const nodes = [node(), node(), node()]
  const { requests, query } = fixture(t, async () => Response.json({ data: [{ time: 42 }] }), nodes)
  const pending = recordPageview({ ...page, selector: '.views' })
  nodes[0].dataset.path = '/elsewhere'
  nodes[1].isConnected = false
  await pending
  assert.equal(query.mock.calls[0].arguments[0], '.views')
  assert.equal(requests.calls.length, 1)
  assert.deepEqual(
    nodes.map((n) => n.textContent),
    ['5', '5', '42']
  )
})

test('keeps the last count on a failed increment without retrying', async (t) => {
  const broken = [
    () => Promise.reject(new TypeError('offline')),
    () => new Response('not JSON'),
    () => Response.json({ data: [{ time: 99 }] }, { status: 503 }),
    () => Response.json({ errno: 1, data: [{ time: 99 }] }),
    () => Response.json({ data: [] }),
    ...[null, '0', -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map(
      (time) => () => Response.json({ data: [{ time }] })
    )
  ]
  let next = 0
  const { target, requests } = fixture(t, () => broken[next++]())
  for (let i = 0; i < broken.length; i++) {
    await recordPageview(page)
    assert.equal(requests.calls.length, i + 1)
    assert.equal(target.textContent, '38')
  }
})
