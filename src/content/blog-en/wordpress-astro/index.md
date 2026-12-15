---
title: "Blog Revamp Log: Migrating from WordPress to Astro"
description: "A log of revamping my blog by moving it from WordPress to Astro."
publishDate: "2026-09-23T06:41:38.627Z"
tags:
  - "astro"
heroImage:
  src: ../../blog/wordpress-astro/rain-in-the-sky.jpg
  color: "#282838"
  alt: "Blog Revamp Log: Migrating from WordPress to Astro"
language: 'en'
draft: false
---

This blog started in February 2026 on WordPress with the Argon theme. WordPress was easy to manage and had a wide range of plugins, but pages often felt slow to load. Over time, Argon began to look a little too busy.

The blogs of [Orac1e](https://orac1e.me) and [CWorld](https://cworld0.com) inspired the move to a static site built with [Astro](https://astro.build) and the [astro-pure](https://github.com/cworld1/astro-theme-pure) theme. These are my notes on the migration.

## Architecture

| Component    | Setup                                                        | Hosted on                                        |
| ------------ | ------------------------------------------------------------ | ------------------------------------------------ |
| Main site    | Astro static build + nginx                                   | Alibaba Cloud ECS, proxied through Cloudflare    |
| Comments     | Self-hosted [Waline](https://waline.js.org) (Node + SQLite)  | The same ECS instance                            |
| Public data  | Daily scheduled job (Python)                                 | The same ECS instance                            |
| Status page  | [UptimeFlare](https://github.com/lyc8503/UptimeFlare)        | Cloudflare Workers                               |
| Analytics    | [Counterscale](https://github.com/benvinegar/counterscale)   | Cloudflare Workers + Analytics Engine            |

## Additional features

astro-pure already had most of the features the blog needed. The main additions were GitHub repository cards and better support for Chinese search. Star and fork counts on the cards and a few figures on the About page update every morning without a full site rebuild.

## Deployment script

Posts are still written in Markdown. With a static site, publishing each one meant organizing the images, setting a cover and theme color, building and uploading the site, then clearing the cache. A deployment script now handles those steps.

```bash
bun run deploy "$HOME/Desktop/Blog/博客翻新日志：从-WordPress-迁移到-Astro.md"
```

The script imports the post and its images, extracts the dominant color from the cover image and leaves the local draft untouched. It shows the changes for review before publishing. See the [deployment notes](https://github.com/residream/residream-blog/blob/main/scripts/README.md) for details.

## Page loading

After the move, Chrome would occasionally crash when opening the next page of the post list. The crashes all occurred in Chrome’s prerendering module, so the site now uses ordinary link prefetching with Astro’s experimental `clientPrerender` turned off.

The image zoom and QR code scripts used to load from jsDelivr. On slower connections in mainland China, the post could be visible well before the menu and table of contents responded to clicks. Both scripts and Waline’s emoji packs are now hosted here. Comments load as you scroll near the end of a post.

## Page transitions

Page navigation and theme changes now use short transitions. A reading progress bar runs along the top of each post.

The analytics, status, and cloud clipboard sub-sites share the main site's header and theme, so the new theme switching has been synced to them as well.


## Acknowledgments

Thanks to Orac1e for sharing his blog’s source code and to these open-source projects for helping me get this blog up and running:

<github-card data-repo="Byforacle/astro-blog"><a href="https://github.com/Byforacle/astro-blog">Orac1e (senior student) · blog source code</a></github-card>

<github-card data-repo="cworld1/astro-theme-pure"><a href="https://github.com/cworld1/astro-theme-pure">astro-theme-pure · blog theme</a></github-card>

<github-card data-repo="Pagefind/pagefind"><a href="https://github.com/Pagefind/pagefind">Pagefind · site search</a></github-card>

<github-card data-repo="walinejs/waline"><a href="https://github.com/walinejs/waline">Waline · comment system</a></github-card>

<github-card data-repo="lyc8503/UptimeFlare"><a href="https://github.com/lyc8503/UptimeFlare">UptimeFlare · website status</a></github-card>

<github-card data-repo="benvinegar/counterscale"><a href="https://github.com/benvinegar/counterscale">Counterscale · visitor analytics</a></github-card>

<github-card data-repo="Jonnyan404/clip9"><a href="https://github.com/Jonnyan404/clip9">Clip9 · cloud clipboard</a></github-card>

- References: the blogs of [Orac1e](https://orac1e.me) and [CWorld](https://cworld0.com)
- Cover image: artwork by the illustrator [catzz](https://space.bilibili.com/308124)
