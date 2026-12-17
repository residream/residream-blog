import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AstroIntegration } from 'astro'

// Only program files belong in the immutable asset directory. Keep Pagefind's
// basePath, entry, indexes, Han hints and article fragments on the live path.
function replaceOnce(source: string, from: string, to: string) {
  const parts = source.split(from)
  if (parts.length !== 2) throw new Error(`Unexpected search asset reference: ${from}`)
  return parts.join(to)
}

export async function writeSearchAssets(root: string) {
  const dir = join(root, 'pagefind')
  const adapter = await readFile(join(root, 'scripts/search/pagefind.js'), 'utf8')
  const files = new Map<string, Buffer>()
  files.set(
    'pagefind.js',
    Buffer.from(replaceOnce(adapter, "'../../pagefind/pagefind.js'", "'./engine.js'"))
  )

  // Pagefind 1.5.2 uses the same base path for programs and data. Resolve the
  // worker and WASM next to the versioned code, including the no-worker path.
  for (const name of ['pagefind.js', 'pagefind-worker.js']) {
    let code = await readFile(join(dir, name), 'utf8')
    const main = name === 'pagefind.js'
    if (main)
      code = replaceOnce(
        code,
        '`${basePath}pagefind-worker.js`',
        'new URL("./pagefind-worker.js",import.meta.url).href'
      )
    const origin = main ? 'import.meta.url' : 'self.location.href'
    code = replaceOnce(
      code,
      '`${this.basePath}wasm.${language}.pagefind`',
      'new URL(`wasm.${language}.pagefind`,' + origin + ').href'
    )
    files.set(main ? 'engine.js' : name, Buffer.from(code))
  }
  const wasm = (await readdir(dir)).filter((f) => /^wasm\.[\w-]+\.pagefind$/.test(f)).sort()
  if (!wasm.length) throw new Error('Missing Pagefind WASM')
  for (const name of wasm) files.set(name, await readFile(join(dir, name)))
  const hash = createHash('sha256')
  for (const [name, contents] of files) hash.update(`${name}:${contents.length}:`).update(contents)
  const folder = `_astro/search-${hash.digest('hex').slice(0, 20)}`
  const target = join(root, folder)
  await mkdir(target, { recursive: true })
  for (const [name, contents] of files) await writeFile(join(target, name), contents)
  return folder
}

export const searchAssets: AstroIntegration = {
  name: 'search-assets',
  hooks: {
    'astro:build:done': async ({ dir, pages }) => {
      let folder
      for (const { pathname } of pages) {
        const path = pathname.replace(/^\/|\/$/g, '')
        if (!/^(?:en\/)?search$/.test(path)) continue
        const file = new URL(`${path}/index.html`, dir)
        let html = await readFile(file, 'utf8')
        if (!html.includes('data-search-adapter')) continue
        folder ??= await writeSearchAssets(fileURLToPath(dir))
        html = replaceOnce(html, '/scripts/search/pagefind.js"', `/${folder}/pagefind.js"`)
        html = replaceOnce(html, '/pagefind/pagefind.js"', `/${folder}/engine.js"`)
        await writeFile(file, html)
      }
    }
  }
}
