// Share the selected file across previews, the article cover and its blurred backdrop.
export function coverSources(width: number) {
  if (width <= 800) return {}
  return { widths: [800, width], sizes: '(min-width: 48rem) 48rem, 100vw' }
}
