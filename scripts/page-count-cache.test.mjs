import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readCounts, saveCount } from '../src/scripts/page-count-cache.ts'

const cacheKey = 'residream:page-counts:v1'
const key = 'views:/project'
const now = Date.now()

function setup(t, locks) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks')
  let data
  const store = {
    getItem(name) {
      assert.equal(name, cacheKey)
      return data
    },
    setItem(name, value) {
      assert.equal(name, cacheKey)
      data = value
    }
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store })
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
    if (previous) Object.defineProperty(navigator, 'locks', previous)
    else delete navigator.locks
  })
  return store
}

test('an older request cannot replace a later count, including zero', async (t) => {
  setup(t)
  await saveCount(key, 42, now - 1)
  await saveCount(key, 41, now - 2)
  assert.equal(readCounts().get(key).value, 42)
  await saveCount(key, 0, now)
  await saveCount(key, 42, now - 1)
  assert.deepEqual(readCounts().get(key), { value: 0, at: now })
})

test('the snapshot is read inside the write lock', async (t) => {
  const gate = Promise.withResolvers()
  const store = setup(t, {
    async request(name, work) {
      assert.equal(name, cacheKey)
      await gate.promise
      work()
    }
  })
  const pending = saveCount(key, 42, now)
  store.setItem(cacheKey, JSON.stringify([['comments:/other', { value: 3, at: now }]]))
  gate.resolve()
  await pending
  assert.deepEqual([...readCounts().keys()], ['comments:/other', key])
})

test('a denied lock still merges the latest valid entries and keeps the 100 entry limit', async (t) => {
  const store = setup(t, { request: () => Promise.reject(new Error('blocked')) })
  store.setItem(
    cacheKey,
    JSON.stringify(Array.from({ length: 100 }, (_, i) => ['views:/' + i, { value: i, at: now }]))
  )
  await saveCount(key, 42, now)
  const read = readCounts()
  assert.equal(read.size, 100)
  assert(!read.has('views:/0'))
  assert.equal(read.get('views:/1').value, 1)
  assert.equal(read.get(key).value, 42)
})

test('expired, malformed and future entries are ignored without blocking display', async (t) => {
  const store = setup(t)
  const old = now - 7 * 86_400_000
  store.setItem(cacheKey, 'broken')
  assert.equal(readCounts().size, 0)
  store.setItem(
    cacheKey,
    JSON.stringify([
      [key, { value: 42, at: old }],
      ['views:/a', { value: 1, at: now + 86_400_000 }],
      ['views:/b', { value: -1, at: now }],
      ['views:/c', { value: '1', at: now }],
      ['other:/a', { value: 42, at: now }]
    ])
  )
  await saveCount(key, 43, old)
  assert.equal(readCounts().size, 0)
  store.setItem = () => {
    throw new Error('full')
  }
  await saveCount(key, 43, now)
  assert.equal(readCounts().size, 0)
})
