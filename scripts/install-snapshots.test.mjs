import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { installSnapshots } from './install-snapshots.ts'

const old = { generatedBy: 'site-ui', version: '0123456789abcdef' }
const next = { ...old, version: 'fedcba9876543210' }
const files = new Map([
  ['style.css', Buffer.from('css')],
  ['fonts/demo.woff2', Buffer.from('font')]
])

async function example(t) {
  const dir = await mkdtemp(join(tmpdir(), 'site-ui-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const snapshots = []
  for (const name of ['first', 'second', 'new']) {
    const parent = join(dir, name)
    const path = join(parent, 'site-ui.json')
    const assets = join(parent, 'public/site-ui')
    await mkdir(join(assets, old.version), { recursive: true })
    await writeFile(join(assets, old.version, 'custom.txt'), 'keep')
    if (name !== 'new') await writeFile(path, JSON.stringify(old))
    snapshots.push({ path, assets, manifest: next })
  }
  const contents = () =>
    Promise.all(
      snapshots.map(async (item) => {
        try {
          return JSON.parse(await readFile(item.path, 'utf8'))
        } catch (e) {
          if (e.code === 'ENOENT') return null
          throw e
        }
      })
    )
  return { dir, snapshots, contents }
}

test('repeated runs retain prior versions and restore missing snapshot files', async (t) => {
  const { snapshots, contents } = await example(t)
  await installSnapshots(snapshots, files)
  const output = join(snapshots[0].assets, next.version)
  await rm(join(output, 'fonts/demo.woff2'))
  await installSnapshots(snapshots, files)
  assert.deepEqual(await contents(), [next, next, next])
  assert.equal(await readFile(join(output, 'fonts/demo.woff2'), 'utf8'), 'font')
  for (const { assets } of snapshots)
    assert.equal(await readFile(join(assets, old.version, 'custom.txt'), 'utf8'), 'keep')
})

test('a changed immutable file blocks the switch without overwriting it', async (t) => {
  const { snapshots, contents } = await example(t)
  const output = join(snapshots[1].assets, next.version)
  await mkdir(output)
  await writeFile(join(output, 'style.css'), 'manual')
  await assert.rejects(installSnapshots(snapshots, files), /conflict/i)
  assert.deepEqual(await contents(), [old, old, null])
  assert.equal(await readFile(join(output, 'style.css'), 'utf8'), 'manual')
})

test('roll back earlier switches and newly created manifests on a late failure', async (t) => {
  const { dir, snapshots, contents } = await example(t)
  const order = [snapshots[0], snapshots[2], snapshots[1]]
  await assert.rejects(
    installSnapshots(order, files, async (from, to) => {
      if (to === snapshots[1].path) throw new Error('simulated full disk')
      await rename(from, to)
    }),
    /full disk/
  )
  assert.deepEqual(await contents(), [old, old, null])
  assert.equal(
    (await readdir(dir, { recursive: true })).filter((n) => n.includes('.ui-stage-')).length,
    0
  )
})

test('never replace invalid or foreign manifests', async (t) => {
  const { snapshots } = await example(t)
  for (const raw of ['{', JSON.stringify({ ...old, generatedBy: 'another tool' })]) {
    await writeFile(snapshots[1].path, raw)
    await assert.rejects(installSnapshots(snapshots, files))
    assert.equal(await readFile(snapshots[0].path, 'utf8'), JSON.stringify(old))
    assert.equal(await readFile(snapshots[1].path, 'utf8'), raw)
  }
})

test('a simultaneous edit is kept and a failed recovery leaves the backup for review', async (t) => {
  const { dir, snapshots } = await example(t)
  const changed = JSON.stringify({ custom: true })
  const first = snapshots[0].path
  await assert.rejects(
    installSnapshots(snapshots, files, async (from, to) => {
      if (to === snapshots[1].path) {
        await writeFile(first, changed)
        throw new Error('second switch failed')
      }
      await rename(from, to)
    }),
    AggregateError
  )
  assert.equal(await readFile(first, 'utf8'), changed)
  const saved = (await readdir(dir, { recursive: true })).filter((name) =>
    name.endsWith('/previous')
  )
  assert.equal(saved.length, 1)
  assert.equal(await readFile(join(dir, saved[0]), 'utf8'), JSON.stringify(old))
})

test('a manifest changed by someone else before its turn is not overwritten', async (t) => {
  const { snapshots } = await example(t)
  const other = snapshots[1].path
  await assert.rejects(
    installSnapshots(snapshots, files, async (from, to) => {
      await rename(from, to)
      if (to === snapshots[0].path) await writeFile(other, 'concurrent change')
    }),
    /changed during sync/
  )
  assert.equal(await readFile(snapshots[0].path, 'utf8'), JSON.stringify(old))
  assert.equal(await readFile(other, 'utf8'), 'concurrent change')
})
