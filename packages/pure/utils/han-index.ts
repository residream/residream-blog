import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

type Fragments = Map<string, string[]>

function summarize(fragments: Fragments) {
  const frequency = new Map<string, number>()
  for (const letters of fragments.values()) {
    for (const letter of new Set(letters)) frequency.set(letter, (frequency.get(letter) || 0) + 1)
  }
  // Common characters alone hardly narrow searches like 题解. Keep adjacent pairs
  // only for characters present on at least three quarters of the pages.
  const common = [...frequency]
    .filter(([, n]) => n * 4 >= fragments.size * 3)
    .map(([letter]) => letter)
    .sort()
    .join('')
  const pages: Record<string, string> = {}
  for (const [id, letters] of fragments) {
    const pairs = new Set<string>()
    for (let i = 1; i < letters.length; i++) {
      if (common.includes(letters[i - 1]) && common.includes(letters[i]))
        pairs.add(letters[i - 1] + letters[i])
    }
    const unique = [...new Set(letters)].sort().join('')
    pages[id] = [unique, ...[...pairs].sort(), ''].join(' ')
  }
  const checksum = createHash('sha256')
    .update(JSON.stringify([common, pages]))
    .digest('base64')
  return { version: 1, common, pages, checksum }
}

// Only read completed Pagefind fragments, so excluded HTML never enters the hints.
// If Pagefind changes its format, omit the optional index and keep normal search.
export async function writeHanIndexes(dir: string) {
  const languages = new Map<string, Fragments>()
  const folder = join(dir, 'fragment')
  const prefix = 'pagefind_dcd'
  for (const name of (await readdir(folder)).sort()) {
    const match = /^(([a-z-]+)_[\da-f]+)\.pf_fragment$/.exec(name)
    if (!match) continue
    const [, id, language] = match
    const text = gunzipSync(await readFile(join(folder, name))).toString('utf8')
    if (!text.startsWith(prefix + '{')) throw new Error('Unsupported Pagefind fragment')
    const { content } = JSON.parse(text.slice(prefix.length))
    if (typeof content !== 'string') throw new Error('Missing Pagefind content')
    const fragments = languages.get(language) ?? new Map<string, string[]>()
    fragments.set(id, content.match(/\p{Script=Han}/gu) ?? [])
    languages.set(language, fragments)
  }
  for (const [language, fragments] of languages) {
    await writeFile(join(dir, `han-${language}.json`), JSON.stringify(summarize(fragments)))
  }
}
