import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

import { figureSources } from './figure-sources.ts'

// Read only completed local build assets, once per cover across pages and languages.
export function coverPreviews(dir: URL) {
  const covers = new Map<string, string>()
  const figures = new Map<string, string>()
  const sizes = figureSources(dir)
  const cover =
    /<(?:a|div)\b(?![^>]*\sstyle=)[^>]*\sdata-cover="(?:list|project|hero)"(?=[^>]*>\s*<img\b[^>]*?\ssrc="(\/_astro\/[\w.-]+\.webp)")/g

  // Standalone illustrations use a smaller preview since there can be dozens in one post.
  const illustration =
    /<p>(\s*<img\b(?=[^>]*\sclass="zoomable")(?=[^>]*\swidth="(\d+)")[^>]*\ssrc="(\/_astro\/[\w.-]+\.webp)"[^>]*>\s*)<\/p>/g

  async function thumbnail(path: string, inline = false) {
    const cache = inline ? figures : covers
    if (cache.has(path)) return
    const size = inline ? 20 : 32
    const file = fileURLToPath(new URL(path.slice(1), dir))
    const preview = await sharp(file)
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .blur(inline ? 0.8 : 1.4)
      .webp({ quality: inline ? 48 : 79 })
      .toBuffer()
    const url = 'url(data:image/webp;base64,' + preview.toString('base64') + ')'
    cache.set(path, url)
  }

  return async (html: string) => {
    if (html.includes('data-cover=')) {
      for (const [, path] of html.matchAll(cover)) await thumbnail(path)
      html = html.replace(
        cover,
        (marker, path) => `${marker} style="--cover-preview:${covers.get(path)}"`
      )
    }
    if (!html.includes('class="zoomable"')) return html
    const sources = new Map<string, string>()
    for (const [, image, width, path] of html.matchAll(illustration)) {
      await thumbnail(path, true)
      if (
        !image.includes(' loading="lazy"') ||
        /\s(?:style|srcset|sizes|data-zoom-src)=/.test(image)
      )
        continue
      const height = Number(image.match(/\sheight="(\d+)"/)?.[1])
      const src = await sizes(path, Number(width), height)
      if (src) sources.set(image, src)
    }
    return html.replace(illustration, (_, image: string, width: string, path: string) => {
      const style = `--inline-width:${width}px;--cover-preview:${figures.get(path)}`
      const source = sources.get(image)
      if (!source) return `<p data-cover="inline" style="${style}">${image}</p>`
      const height = image.match(/\sheight="(\d+)"/)![1]
      const stable = image.replace('<img ', `<img style="aspect-ratio:${width}/${height}" `)
      return `<p><picture data-cover="inline" style="margin:0;${style}">${source}${stable}</picture></p>`
    })
  }
}
