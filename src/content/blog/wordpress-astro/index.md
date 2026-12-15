---
title: "博客翻新日志：从 WordPress 迁移到 Astro"
description: "从 WordPress 到 Astro 的博客翻新记录。"
publishDate: "2026-09-23T06:41:38.627Z"
tags:
  - "astro"
heroImage:
  src: ./rain-in-the-sky.jpg
  color: "#282838"
  alt: 博客翻新日志：从 WordPress 迁移到 Astro
language: 'zh-CN'
draft: false
---

原博客本来是 2026 年 2 月搭建的，一直跑在 WordPress + Argon 主题上，但后来发现这种动态网页虽然管理起来比较方便，WordPress 的生态也比较齐全，但网站的加载速度一直感觉一般，并且 Argon 主题也越用越觉得花哨

所以最近参考了 [Orac1e](https://orac1e.me) 和 [CWorld](https://cworld0.com) 的博客，把整站换成了 [Astro](https://astro.build) + [astro-pure](https://github.com/cworld1/astro-theme-pure) 主题的静态站，这篇记录一下迁移日志

## 架构

| 部分     | 方案                                                       | 部署位置                              |
| -------- | ---------------------------------------------------------- | ------------------------------------- |
| 主站     | Astro 静态构建 + nginx                                     | 阿里云 ECS，经 Cloudflare 代理        |
| 评论     | 自建 [Waline](https://waline.js.org)（Node + SQLite）      | 同一台 ECS                            |
| 公开数据 | 每日定时任务（Python）                                     | 同一台 ECS                            |
| 状态页   | [UptimeFlare](https://github.com/lyc8503/UptimeFlare)      | Cloudflare Workers                    |
| 访问统计 | [Counterscale](https://github.com/benvinegar/counterscale) | Cloudflare Workers + Analytics Engine |

## 功能补充

astro-pure 本身的功能已经比较齐全了，另外加了 GitHub 项目卡片，改了下中文搜索。项目的 Stars、Forks 和 About 页的几项数据每天凌晨更新一次，不用重新构建整站

## 部署脚本

换成静态站以后，文章还是用 Markdown 写，不过每次发布都要整理图片、设置头图和主题色，再构建、上传、清缓存，比较麻烦。后来写了个部署脚本

```bash
bun run deploy "$HOME/Desktop/Blog/博客翻新日志：从-WordPress-迁移到-Astro.md"
```

脚本会把文章和用到的图片一起导入博客，自动提取头图的主色，原稿仍然留在本地。确认改动后再发布，具体用法见[部署说明](https://github.com/residream/residream-blog/blob/main/scripts/README.md)

## 加载优化

博客上线后，用 Chrome 在文章列表翻页时偶尔会闪退。几次崩溃都出在 Chrome 的预渲染模块，后来就关掉了 Astro 实验性的 `clientPrerender`，只保留普通的链接预取

原来文章页的图片放大和二维码脚本都是从 jsDelivr 加载的，国内访问有时比较慢，文章已经显示出来了，菜单和目录却还点不了。后来把这两个脚本和 Waline 的表情包都放到了本站，评论区也改成了快滚到文末时再加载

## 页面动效

站内跳转和明暗主题切换加了过渡动画，文章页顶部也加了一条阅读进度条

访问统计、网站状态和云剪贴板三个子站共用主站的页头和主题，新的主题切换也一并同步了过去


## 致谢

感谢 Orac1e 学长的博客源码和这些开源项目，让博客能顺利搭起来：

<github-card data-repo="Byforacle/astro-blog"><a href="https://github.com/Byforacle/astro-blog">Orac1e 学长 · 博客源码</a></github-card>

<github-card data-repo="cworld1/astro-theme-pure"><a href="https://github.com/cworld1/astro-theme-pure">astro-theme-pure · 博客主题</a></github-card>

<github-card data-repo="Pagefind/pagefind"><a href="https://github.com/Pagefind/pagefind">Pagefind · 站内搜索</a></github-card>

<github-card data-repo="walinejs/waline"><a href="https://github.com/walinejs/waline">Waline · 评论系统</a></github-card>

<github-card data-repo="lyc8503/UptimeFlare"><a href="https://github.com/lyc8503/UptimeFlare">UptimeFlare · 网站状态</a></github-card>

<github-card data-repo="benvinegar/counterscale"><a href="https://github.com/benvinegar/counterscale">Counterscale · 访问统计</a></github-card>

<github-card data-repo="Jonnyan404/clip9"><a href="https://github.com/Jonnyan404/clip9">Clip9 · 云剪贴板 Clip</a></github-card>

- 参考：[Orac1e](https://orac1e.me) 和 [CWorld](https://cworld0.com) 的博客
- 头图：画师 [catzz](https://space.bilibili.com/308124) 的作品
