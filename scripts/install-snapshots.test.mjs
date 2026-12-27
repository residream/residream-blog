import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { installClient, installSnapshots } from './install-snapshots.ts'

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

async function installed(t) {
  const { snapshots, contents } = await example(t)
  const targets = snapshots.slice(0, 2)
  for (const [i, { path, assets }] of targets.entries()) {
    const version = i ? 'bcdef0123456789a' : old.version
    const root = join(assets, version)
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'style.css'), 'site ' + i)
    await writeFile(join(root, 'client.js'), 'original')
    await writeFile(
      path,
      JSON.stringify({
        generatedBy: old.generatedBy,
        version,
        stylesheet: `/site-ui/${version}/style.css`,
        client: `/site-ui/${version}/client.js`,
        header: 'app ' + i,
        footer: 'footer',
        fontPreloads: [`/site-ui/${version}/fonts/example.woff2`]
      })
    )
  }
  return { targets, contents, before: await contents() }
}

test('client-only sync changes one URL, retains both styles and can restore its script', async (t) => {
  const { targets, contents, before } = await installed(t)
  const script = Buffer.from('updated')
  await installClient(targets, old.generatedBy, script)
  const [first, second] = await contents()
  assert.match(first.client, /^\/site-ui\/[0-9a-f]{16}\/client\.js$/)
  assert.notEqual(first.client, before[0].client)
  assert.equal(second.client, first.client)
  for (const [i, item] of [first, second].entries()) {
    assert.deepEqual(item, { ...before[i], client: first.client })
    const dir = targets[i].assets
    assert.equal(await readFile(join(dir, item.version, 'style.css'), 'utf8'), 'site ' + i)
    assert.equal(await readFile(join(dir, item.version, 'client.js'), 'utf8'), 'original')
    assert.deepEqual(await readFile(join(dir, item.client.slice('/site-ui/'.length))), script)
  }
  const file = join(targets[0].assets, first.client.slice('/site-ui/'.length))
  await rm(file)
  await installClient(targets, old.generatedBy, script, assert.fail)
  assert.deepEqual(await readFile(file), script)
  await writeFile(file, 'other')
  await assert.rejects(installClient(targets, old.generatedBy, script), /conflict/i)
  assert.equal(await readFile(file, 'utf8'), 'other')
})

test('client-only sync keeps an identical full snapshot and rolls back a late failure', async (t) => {
  const { targets, contents, before } = await installed(t)
  await installClient(targets, old.generatedBy, Buffer.from('original'), assert.fail)
  const client = Buffer.from('new')
  await assert.rejects(
    installClient(targets, old.generatedBy, client, async (from, to) => {
      if (to === targets[1].path) throw new Error('second switch failed')
      await rename(from, to)
    }),
    /second switch failed/
  )
  assert.deepEqual(await contents(), before)
  await installClient(targets, old.generatedBy, client)
  await installSnapshots(targets, files)
  assert.deepEqual(await contents(), [next, next, null])
})

test('client-only sync requires a known snapshot with a valid client and stylesheet', async (t) => {
  const { targets, before } = await installed(t)
  const { path, assets } = targets[1]
  const update = () => installClient(targets, old.generatedBy, Buffer.from('updated'))
  await rm(path)
  await assert.rejects(update, /existing UI snapshot/)
  for (const invalid of [
    { generatedBy: 'elsewhere' },
    { stylesheet: '/other.css' },
    { client: '/site-ui/../client.js' }
  ]) {
    await writeFile(path, JSON.stringify({ ...before[1], ...invalid }))
    await assert.rejects(update, /manifest|snapshot/)
  }
  await writeFile(path, JSON.stringify(before[1]))
  await rm(join(assets, before[1].version, 'style.css'))
  await assert.rejects(update, /existing UI snapshot/)
  assert.deepEqual(JSON.parse(await readFile(targets[0].path, 'utf8')), before[0])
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
