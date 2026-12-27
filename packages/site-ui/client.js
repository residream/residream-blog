;(() => {
  if (customElements.get('rd-header')) return
  // The new theme spreads in a circle from the toggle where view transitions are available
  function switchTheme(origin) {
    const apply = () => {
      const preference = window.ResidreamUI.next()
      document.dispatchEvent(
        new CustomEvent('toast', { detail: { message: `Set theme to ${preference}` } })
      )
    }
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches)
      return apply()
    const { left, top, width, height } = origin.getBoundingClientRect()
    const x = left + width / 2
    const y = top + height / 2
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    // For this transition only: no cross-fade, and the header is revealed with the page
    const style = document.createElement('style')
    style.textContent =
      '::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}' +
      'rd-header{view-transition-name:none!important}'
    document.head.append(style)
    const transition = document.startViewTransition(apply)
    transition.ready
      .then(() =>
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 350, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' }
        )
      )
      .catch(() => {})
    transition.finished.catch(() => {}).then(() => style.remove())
  }
  class SiteHeader extends HTMLElement {
    connectedCallback() {
      window.ResidreamUI?.setTheme()
      this.controller?.abort()
      this.controller = new AbortController()
      const options = { signal: this.controller.signal }
      let previous = window.scrollY
      this.classList.toggle('not-top', previous > 20)
      this.dataset.show = 'true'
      const menu = (open) => {
        const drawer = this.querySelector('#headerExpandContent')
        // Closed links must stop receiving focus immediately, even during a fade.
        if (drawer)
          drawer.inert =
            !open && matchMedia('(width < 640px) and (prefers-reduced-motion: reduce)').matches
        this.classList.toggle('expanded', open)
        this.querySelector('[data-rd-menu-toggle]')?.setAttribute('aria-expanded', String(open))
      }
      this.addEventListener(
        'click',
        (event) => {
          const target = event.target instanceof Element ? event.target : null
          const themeToggle = target?.closest('[data-rd-theme-toggle]')
          if (themeToggle) switchTheme(themeToggle)
          else if (target?.closest('[data-rd-menu-toggle]')) {
            const open = !this.classList.contains('expanded')
            menu(open)
            // The links precede the toggle in the tab order.
            if (open && (event.detail === 0 || event.pointerType === ''))
              this.querySelector('#headerExpandContent a[href]')?.focus({ preventScroll: true })
          } else if (target?.closest('a')) menu(false)
        },
        options
      )
      const closeOutside = (event) => {
        if (this.classList.contains('expanded') && !this.contains(event.target)) menu(false)
      }
      document.addEventListener('click', closeOutside, options)
      document.addEventListener('focusin', closeOutside, options)
      document.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Escape' && this.classList.contains('expanded')) {
            menu(false)
            this.querySelector('[data-rd-menu-toggle]')?.focus()
          }
        },
        options
      )
      // Returning to the top should reveal the header at once. Only defer
      // reopening it during a burst of repeated, fast direction changes.
      let lastTime = 0
      let lastUp = -Infinity
      let reversingUntil = 0
      let holdUntil = 0
      let timer
      let show = true
      const apply = () => {
        // Inertia can begin or reverse a transition after pointerdown.
        if (this.dataset.navPressed) return
        const ready = performance.now() >= holdUntil
        if (ready || previous > 20) this.classList.toggle('not-top', previous > 20)
        if ((ready || !show) && this.dataset.show !== String(show)) this.dataset.show = String(show)
      }
      const settle = () => {
        const wait = holdUntil - performance.now()
        if (wait > 0) timer = setTimeout(settle, wait)
        else {
          timer = undefined
          apply()
        }
      }
      const cancel = () => {
        clearTimeout(timer)
        timer = undefined
        lastTime = holdUntil = reversingUntil = 0
        lastUp = -Infinity
      }
      const scroll = () => {
        const current = Math.max(0, window.scrollY)
        if (previous === current) return
        const now = performance.now()
        const delta = current - previous
        const elapsed = now - lastTime
        lastTime = now
        previous = current
        show = current < 350 || delta < 0
        const fast = Math.abs(delta) > Math.max(8, Math.min(elapsed, 40)) * 1.6
        if (fast && delta < 0) lastUp = now
        if (fast && delta > 0 && now - lastUp < 450) reversingUntil = now + 450
        if (now < reversingUntil) {
          if (fast) holdUntil = now + 150
          // Trackpads often start a fast swipe with a single small delta.
          else if (elapsed > 55 && delta < 0 && this.dataset.show === 'false')
            holdUntil = Math.max(holdUntil, now + 40)
        }
        apply()
        if (now < holdUntil && timer === undefined) {
          timer = setTimeout(settle, holdUntil - now)
        }
      }
      this.addEventListener('rd:nav-release', apply, options)
      this.controller.signal.addEventListener('abort', cancel, { once: true })
      window.addEventListener('scroll', scroll, { ...options, passive: true })
      window.addEventListener(
        'rd:scroll-restored',
        () => {
          cancel()
          previous = Math.max(0, window.scrollY)
          show = true
          apply()
        },
        options
      )
      // Keep a navigation item in place while it is pressed. A drag off the link
      // must still cancel the click, so leave pointer targeting to the browser.
      this.addEventListener(
        'pointerdown',
        (event) => {
          if (!event.isPrimary || event.button !== 0 || this.dataset.navPressed) return
          if (!(event.target instanceof Element) || !event.target.closest('a, button')) return
          this.dataset.navPressed = 'true'
          const moving = (this.getAnimations?.({ subtree: true }) ?? []).filter(
            (motion) =>
              motion.playState === 'running' &&
              'transitionProperty' in motion &&
              /^(margin-|padding-|column-gap|transform$|--rd-header-visibility$)/.test(
                String(motion.transitionProperty)
              )
          )
          for (const motion of moving) {
            // pause() alone may advance by another frame, past the edge of the link.
            const at = motion.currentTime
            motion.pause()
            if (at !== null) motion.currentTime = at
          }
          const controller = new AbortController()
          const options = { signal: controller.signal }
          const release = () => {
            controller.abort()
            delete this.dataset.navPressed
            for (const motion of moving) {
              if (motion.playState === 'paused') motion.play()
            }
            this.dispatchEvent(new Event('rd:nav-release'))
          }
          this.controller.signal.addEventListener('abort', release, options)
          this.addEventListener('pointerleave', release, options)
          window.addEventListener('blur', release, options)
          for (const name of ['pointerup', 'pointercancel', 'pagehide', 'dragstart'])
            window.addEventListener(name, release, { ...options, capture: true })
        },
        { ...options, passive: true }
      )
      window.addEventListener(
        'resize',
        () => {
          if (window.innerWidth >= 640) menu(false)
        },
        options
      )
    }
    disconnectedCallback() {
      this.controller?.abort()
    }
  }
  customElements.define('rd-header', SiteHeader)
  let currentToast = null
  document.addEventListener('toast', (event) => {
    // A new message replaces the visible one instead of stacking on top of it
    currentToast?.remove()
    const toast = document.createElement('div')
    toast.setAttribute('role', 'status')
    const icon = document.querySelector('template[data-rd-toast-icon]')
    toast.className = icon?.getAttribute('data-rd-toast-class') || ''
    if (icon) toast.append(icon.content.cloneNode(true))
    const message = document.createElement('span')
    message.textContent = String(event.detail?.message || '')
    toast.append(message)
    document.body.append(toast)
    currentToast = toast
    setTimeout(() => {
      const done = () => {
        toast.remove()
        if (currentToast === toast) currentToast = null
      }
      if (!toast.isConnected || !toast.animate) return done()
      // Animated from script, so the sub-sites need no extra CSS for it
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches
      toast
        .animate(
          [{ opacity: 1 }, { opacity: 0, transform: still ? 'none' : 'translateY(0.5rem)' }],
          { duration: 200, easing: 'ease-in', fill: 'forwards' }
        )
        .finished.then(done, done)
    }, event.detail?.time || 3000)
  })
})()
