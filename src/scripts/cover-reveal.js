// Inline after the cards so loading can start before the rest of the page is parsed.
;(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const pending = new Map()
  const queued = new Map()
  const start = (card) => {
    const image = queued.get(card)
    if (!image) return
    queued.delete(card)
    image.style.clipPath = ''
  }
  let timer

  // Fetch in parallel, reveal in reading order. A stalled cover must not block the page.
  function flush(printing = false) {
    clearTimeout(timer)
    const now = performance.now()
    // Use one deadline for the entire visible batch, not a fresh timeout per card.
    let deadline = Infinity
    for (const job of pending.values()) {
      if (job.visible && job.show) deadline = Math.min(deadline, job.ready + 800)
    }
    let waiting = false
    let earlier = false
    const batch = []
    let duration
    for (const [card, job] of pending) {
      if (!job.show) {
        earlier = true
        if (job.visible) waiting = true
        continue
      }
      if (waiting && job.visible && !printing && deadline > now) {
        timer = setTimeout(flush, Math.ceil(deadline - now))
        break
      }
      if (earlier && !job.visible && !printing) continue
      pending.delete(card)
      observer?.unobserve(card)
      const animate = job.visible && !printing
      const group = animate && card.closest('.animate')
      const fade = animate && (!group || getComputedStyle(group).opacity === '1')
      if (fade && job.timed) duration ??= reduce.matches ? 100 : scrollY ? 120 : 180
      batch.push([job, fade])
    }
    // Read the scroll position once before any sibling changes styles.
    for (const [job, fade] of batch) job.show(fade, duration)
  }

  const observer =
    window.IntersectionObserver &&
    new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const job = pending.get(target)
        if (!job) continue
        if (isIntersecting && !job.visible && job.show) job.ready = performance.now()
        job.visible = isIntersecting
        if (isIntersecting) start(target)
      }
      flush()
    })

  for (const image of document.querySelectorAll(
    '[data-cover] > img:first-of-type, .prose p > img.zoomable:only-child'
  )) {
    if (image.complete && image.naturalWidth && !pending.size) continue
    const card = image.parentElement
    const inline = image.classList.contains('zoomable')
    const plain = inline && !card.dataset.cover
    if (plain) {
      if (card.textContent.trim() || !image.hasAttribute('width')) continue
      card.style.setProperty('--inline-width', image.getAttribute('width') + 'px')
    }
    const job = { visible: true, timed: plain || card.dataset.cover === 'list' }
    pending.set(card, job)
    observer?.observe(card)
    // Leave lazy loading to the browser. Unclip each card when needed or as a slot frees.
    if (observer && card.dataset.cover === 'list' && image.loading === 'lazy' && !image.complete) {
      queued.set(card, image)
      image.style.clipPath = 'inset(50%)'
    }
    card.dataset.coverState = inline ? 'inline' : 'pending'
    const show = () => {
      delete card.dataset.coverState
      if (plain) card.style.removeProperty('--inline-width')
    }
    const ready = async () => {
      // A failed responsive source does not make the browser try img.src.
      // Keep this slot in order while the original loads, with one fallback.
      if (
        !image.naturalWidth &&
        inline &&
        card.tagName === 'PICTURE' &&
        image.currentSrc !== image.src
      ) {
        const source = card.querySelector('source')
        if (source) {
          image.addEventListener('load', ready)
          image.addEventListener('error', ready)
          source.remove()
          return
        }
      }
      image.removeEventListener('load', ready)
      image.removeEventListener('error', ready)
      start(card)
      start(queued.keys().next().value)
      if (!image.naturalWidth) {
        pending.delete(card)
        observer?.unobserve(card)
        // Keep a cover's own preview on failure. Illustrations retain their native alt text.
        if (!inline && card.style.getPropertyValue('--cover-preview')) {
          card.dataset.coverState = 'fallback'
          image.addEventListener('load', show, { once: true })
        } else show()
        flush()
        return
      }
      if (job.visible) {
        try {
          await image.decode()
        } catch {
          // Resizing may have selected a different source.
        }
      }
      job.ready = performance.now()
      job.show = (fade, duration) => {
        if (!fade && !plain) card.style.setProperty('--cover-duration', '0s')
        show()
        if (fade && job.timed)
          image.animate?.([{ opacity: 0 }, {}], {
            duration,
            easing: 'cubic-bezier(.2, .8, .3, 1)'
          })
      }
      flush()
    }
    if (image.complete) ready()
    else {
      image.addEventListener('load', ready)
      image.addEventListener('error', ready)
    }
  }

  const release = () => queued.forEach((_, card) => start(card))
  if (queued.size) window.addEventListener('load', release, { once: true })
  window.addEventListener(
    'beforeprint',
    () => {
      release()
      flush(true)
    },
    { once: true }
  )
})()
