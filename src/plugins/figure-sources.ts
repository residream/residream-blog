import { createHash } from 'node:crypto'
import { stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

// A figure can be zoomed to the viewport. Do not size it just for the text column.
export function figureSources(dir: URL) {
  const cache = new Map<string, string>()
  return async (src: string, width: number, height: number) => {
    if (width < 1000 || !height || !/^\/_astro\/[\w.-]+\.webp$/.test(src)) return ''
    if (cache.has(src)) return cache.get(src)!
    cache.set(src, '')
    const file = fileURLToPath(new URL(src.slice(1), dir))
    const { size } = await stat(file)
    if (size < 32 * 1024) return ''
    const meta = await sharp(file).metadata()
    if (meta.width !== width || meta.height !== height || (meta.pages ?? 1) > 1) return ''

    const versions: string[] = []
    let limit = 0
    for (const w of [800, 1200, 1536]) {
      if (w > width * 0.85) break
      const data = await sharp(file)
        .resize({ width: w, withoutEnlargement: true })
        .webp({ quality: 92, smartSubsample: true })
        .toBuffer()
      if (data.length > size * 0.8) continue
      const id = createHash('sha256').update(data).digest('hex').slice(0, 16)
      const path = `_astro/figure-${w}.${id}.webp`
      await writeFile(new URL(path, dir), data)
      versions.push(`/${path} ${w}w`)
      limit = w
    }
    if (!versions.length) return ''
    versions.push(`${src} ${width}w`)
    // Allow extra pixels for fine text at full-screen zoom. Outside the
    // smaller sizes keep the original and its true intrinsic dimensions.
    const source = `<source media="(max-width: ${limit}px)" sizes="125vw" srcset="${versions.join(', ')}">`
    cache.set(src, source)
    return source
  }
}
