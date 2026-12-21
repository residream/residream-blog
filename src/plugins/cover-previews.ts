import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

// Read only completed local build assets, once per cover across pages and languages.
export function coverPreviews(dir: URL) {
  const covers = new Map<string, string>()
  const figures = new Map<string, string>()
  const cover =
    /<(?:a|div)\b(?![^>]*\sstyle=)[^>]*\sdata-cover="(?:list|project|hero)"(?=[^>]*>\s*<img\b[^>]*?\ssrc="(\/_astro\/[\w.-]+\.webp)")/g

  // Standalone illustrations use a smaller preview since there can be dozens in one post.
  const illustration =
    /<p(?=>\s*<img\b(?=[^>]*\sclass="zoomable")(?=[^>]*\swidth="(\d+)")[^>]*\ssrc="(\/_astro\/[\w.-]+\.webp)"[^>]*>\s*<\/p>)/g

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
    for (const [, , path] of html.matchAll(illustration)) await thumbnail(path, true)
    return html.replace(
      illustration,
      (_, width, path) =>
        `<p data-cover="inline" style="--inline-width:${width}px;--cover-preview:${figures.get(path)}"`
    )
  }
}
