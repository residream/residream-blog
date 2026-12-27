import { createHash } from 'node:crypto'
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  unlink,
  writeFile
} from 'node:fs/promises'
import { dirname, join } from 'node:path'

type Target = { path: string; assets: string }
type Manifest = { generatedBy: string; version: string }
type Snapshot = Target & { manifest: Manifest }
type Stage = { path: string; tmp: string; previous: string | null; next: string }

function readManifest(path: string, raw: string | null, generatedBy: string) {
  if (raw === null) return null
  const value = JSON.parse(raw) as Manifest & { stylesheet?: string; client?: string }
  if (
    value?.generatedBy !== generatedBy ||
    typeof value.version !== 'string' ||
    !/^[a-f0-9]{16}$/.test(value.version)
  ) {
    throw new Error(`Unrecognized UI manifest at ${path}`)
  }
  return value
}

async function existing(path: string) {
  try {
    const stat = await lstat(path)
    if (!stat.isFile()) throw new Error(`Expected a regular file at ${path}`)
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

// A snapshot can exist without its ignored fonts after a fresh checkout.
// Install only absent files. Never rewrite an already served content address.
async function installFiles(output: string, files: Map<string, Buffer>, tmp: string) {
  let index = 0
  for (const [name, content] of files) {
    const path = join(output, name)
    const current = await existing(path)
    if (current !== null) {
      if (!current.equals(content)) throw new Error(`Snapshot conflict at ${path}`)
      continue
    }
    await mkdir(dirname(path), { recursive: true })
    const ready = join(tmp, String(index++))
    await writeFile(ready, content)
    // link publishes complete bytes and fails if another writer got there first.
    await link(ready, path)
  }
}

export function installSnapshots(
  targets: Snapshot[],
  files: Map<string, Buffer>,
  replace: (from: string, to: string) => Promise<void> = rename
) {
  return install(targets, files, replace, ({ path, manifest }, previous) => {
    readManifest(path, previous, manifest.generatedBy)
    return { manifest, resourceVersion: manifest.version }
  })
}

// Keep the version of the stylesheet and fonts. Only the client URL changes.
export function installClient(
  targets: Target[],
  generatedBy: string,
  client: Buffer,
  replace: (from: string, to: string) => Promise<void> = rename
) {
  const version = createHash('sha256').update(client).digest('hex').slice(0, 16)
  const files = new Map([['client.js', client]])
  return install(targets, files, replace, async ({ path, assets }, previous) => {
    const current = readManifest(path, previous, generatedBy)
    const oldVersion =
      typeof current?.client === 'string'
        ? current.client.match(/^\/site-ui\/([a-f0-9]{16})\/client\.js$/)?.[1]
        : undefined
    if (
      !current ||
      !oldVersion ||
      current.stylesheet !== `/site-ui/${current.version}/style.css` ||
      !(await existing(join(assets, current.version, 'style.css')))
    ) {
      throw new Error(`Expected an existing UI snapshot at ${path}`)
    }
    const prior = join(assets, oldVersion, 'client.js')
    if ((await existing(prior))?.equals(client)) return null
    return {
      resourceVersion: version,
      manifest: { ...current, client: `/site-ui/${version}/client.js` }
    }
  })
}

type Update = { manifest: Manifest; resourceVersion: string } | null

async function install<T extends Target>(
  targets: T[],
  files: Map<string, Buffer>,
  replace: (from: string, to: string) => Promise<void>,
  prepare: (target: T, previous: string | null) => Update | Promise<Update>
) {
  const staged: Stage[] = []
  const switched: Stage[] = []
  const keep = new Set<string>()
  try {
    for (const target of targets) {
      const { path, assets } = target
      const previous = (await existing(path))?.toString('utf8') ?? null
      const update = await prepare(target, previous)
      if (!update) continue
      const { manifest, resourceVersion } = update
      const tmp = await mkdtemp(join(dirname(path), '.ui-stage-'))
      const next = JSON.stringify(manifest, null, 2) + '\n'
      staged.push({ path, tmp, previous, next })
      if (previous !== null) await writeFile(join(tmp, 'previous'), previous)
      await writeFile(join(tmp, 'next'), next)
      await installFiles(join(assets, resourceVersion), files, tmp)
    }

    for (const item of staged) {
      const { path, previous, next, tmp } = item
      if (previous === next) continue
      if (((await existing(path))?.toString('utf8') ?? null) !== previous) {
        throw new Error(`UI manifest changed during sync at ${path}`)
      }
      await replace(join(tmp, 'next'), path)
      switched.push(item)
    }
  } catch (error) {
    const failures = [error]
    for (const { path, previous, next, tmp } of switched.reverse()) {
      try {
        if ((await existing(path))?.toString('utf8') !== next) throw new Error('Concurrent edit')
        if (previous === null) await unlink(path)
        else await rename(join(tmp, 'previous'), path)
      } catch (cause) {
        keep.add(tmp)
        failures.push(new Error(`Could not restore ${path}. Check ${tmp}`, { cause }))
      }
    }
    if (keep.size) throw new AggregateError(failures, 'UI sync needs manual recovery')
    throw error
  } finally {
    for (const { tmp } of staged) {
      if (!keep.has(tmp)) await rm(tmp, { recursive: true, force: true })
    }
  }
}
