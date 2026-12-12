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

type Snapshot = {
  path: string
  assets: string
  manifest: { generatedBy: string; version: string }
}
type Stage = { path: string; tmp: string; previous: string | null; next: string }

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
async function installFiles(snapshot: Snapshot, files: Map<string, Buffer>, tmp: string) {
  const output = join(snapshot.assets, snapshot.manifest.version)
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

export async function installSnapshots(
  targets: Snapshot[],
  files: Map<string, Buffer>,
  replace: (from: string, to: string) => Promise<void> = rename
) {
  const staged: Stage[] = []
  const switched: Stage[] = []
  const keep = new Set<string>()
  try {
    for (const target of targets) {
      const { path, manifest } = target
      const previous = (await existing(path))?.toString('utf8') ?? null
      if (previous !== null) {
        const old = JSON.parse(previous)
        if (old?.generatedBy !== manifest.generatedBy || !/^[a-f0-9]{16}$/.test(old.version)) {
          throw new Error(`Unrecognized UI manifest at ${path}`)
        }
      }
      const tmp = await mkdtemp(join(dirname(path), '.ui-stage-'))
      const next = JSON.stringify(manifest, null, 2) + '\n'
      staged.push({ path, tmp, previous, next })
      if (previous !== null) await writeFile(join(tmp, 'previous'), previous)
      await writeFile(join(tmp, 'next'), next)
      await installFiles(target, files, tmp)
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
