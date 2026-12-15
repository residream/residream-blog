import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as pagefind from 'pagefind'

import {
  prepareSearchRuntime,
  surfaceSearchErrors
} from '../packages/pure/utils/pagefind-runtime.ts'

test('the installed Pagefind emits the expected worker and browser code', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pagefind-runtime-'))
  t.after(async () => {
    await pagefind.close()
    await rm(dir, { force: true, recursive: true })
  })
  const { index } = await pagefind.createIndex()
  await index.addCustomRecord({ url: '/test', content: 'example', language: 'en' })
  const { errors } = await index.writeFiles({ outputPath: dir })
  assert.deepEqual(errors, [])
  await prepareSearchRuntime(dir)
  for (const name of ['pagefind.js', 'pagefind-worker.js']) {
    const code = await readFile(join(dir, name), 'utf8')
    assert.ok(code.includes('if(!response.ok)'))
    assert.ok(!code.includes('Failed to load the index chunk'))
    assert.throws(() => surfaceSearchErrors(code), /Unexpected Pagefind runtime/)
    assert.throws(() => surfaceSearchErrors('changed version'), /upgrading/)
  }
})
