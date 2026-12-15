import { fileURLToPath } from 'node:url'
// Astro
import type { AstroIntegration, RehypePlugins, RemarkPlugins } from 'astro'
import { isUnifiedProcessor, unified } from '@astrojs/markdown-remark'
// Integrations
import mdx from '@astrojs/mdx'
import sitemap from '@astrojs/sitemap'
import UnoCSS from '@unocss/astro'
import { AstroError } from 'astro/errors'
import * as pagefind from 'pagefind'

import rehypeExternalLinks from './plugins/rehype-external-links'
import rehypeImageCaption from './plugins/rehype-image-caption'
import { remarkAddZoomable, remarkReadingTime } from './plugins/remark-plugins'
import { vitePluginUserConfig } from './plugins/virtual-user-config'
import { UserConfigSchema, type UserInputConfig } from './types/user-config'
import { parseWithFriendlyErrors } from './utils/error-map'
import { writeHanIndexes } from './utils/han-index'
import { prepareSearchRuntime } from './utils/pagefind-runtime'

export default function AstroPureIntegration(opts: UserInputConfig): AstroIntegration {
  if (typeof opts !== 'object' || opts === null || Array.isArray(opts))
    throw new AstroError(
      'Invalid config passed to astro-pure integration',
      'The astro-pure integration expects a right configuration object with at least a `title` property.\n\n'
    )
  const integrations: AstroIntegration[] = []
  const remarkPlugins: RemarkPlugins = []
  const rehypePlugins: RehypePlugins = []

  return {
    name: 'astro-pure',
    hooks: {
      'astro:config:setup': async ({ config, updateConfig }) => {
        const userConfig = parseWithFriendlyErrors(
          UserConfigSchema,
          opts,
          'Invalid config passed to astro-pure integration'
        )

        // Add built-in integrations only if they are not already added by the user through the
        // config or by a plugin.
        const allIntegrations = [...config.integrations, ...integrations]
        if (!allIntegrations.find(({ name }) => name === '@astrojs/sitemap')) {
          integrations.push(
            sitemap({ filter: (page) => !/\/404(?:\.html)?\/?$/.test(new URL(page).pathname) })
          )
        }
        if (!allIntegrations.find(({ name }) => name === '@astrojs/mdx')) {
          integrations.push(mdx({ optimize: true }))
        }
        if (!allIntegrations.find(({ name }) => name === 'unocss')) {
          integrations.push(UnoCSS({ injectReset: true }))
        }

        // Add supported remark plugins based on user config.
        if (userConfig.integ.mediumZoom.enable)
          remarkPlugins.push([remarkAddZoomable, userConfig.integ.mediumZoom.options])
        remarkPlugins.push(remarkReadingTime)

        // Add supported rehype plugins based on user config.
        rehypePlugins.push([
          rehypeExternalLinks,
          {
            content: { type: 'text', value: userConfig.content.externalLinks.content },
            contentProperties: userConfig.content.externalLinks.properties
          }
        ])
        // Add image caption support
        if (userConfig.content.imageCaption) rehypePlugins.push(rehypeImageCaption)

        // Add integrations immediately after Starlight in the config array.
        // This ensures users can add integrations before/after Starlight and we respect that order.
        const selfIndex = config.integrations.findIndex((i) => i.name === 'astro-pure')
        config.integrations.splice(selfIndex + 1, 0, ...integrations)

        updateConfig({
          vite: {
            // @ts-ignore
            plugins: [vitePluginUserConfig(userConfig, config)]
          },
          markdown: {
            processor: unified({
              ...(isUnifiedProcessor(config.markdown.processor)
                ? config.markdown.processor.options
                : {}),
              remarkPlugins: [
                ...(isUnifiedProcessor(config.markdown.processor)
                  ? config.markdown.processor.options.remarkPlugins
                  : []),
                ...remarkPlugins
              ],
              rehypePlugins: [
                ...(isUnifiedProcessor(config.markdown.processor)
                  ? config.markdown.processor.options.rehypePlugins
                  : []),
                ...rehypePlugins
              ]
            })
          },
          scopedStyleStrategy: 'where',
          // If not already configured, default to prefetching all links on hover.
          prefetch: config.prefetch ?? { prefetchAll: true }
        })
      },

      'astro:build:done': async ({ dir, logger }) => {
        // Pagefind index hook
        if (!opts.integ.pagefind) return
        try {
          const targetDir = fileURLToPath(dir)

          // Create index
          const { index, errors } = await pagefind.createIndex()
          if (!index || errors.length) {
            throw new Error(`Failed to create Pagefind index: ${errors.join('; ')}`)
          }

          // Write index files to the `./pagefind/`
          const indexed = await index.addDirectory({ path: targetDir })
          if (indexed.errors.length || !indexed.page_count)
            throw new Error(`Pagefind indexing failed: ${indexed.errors.join('; ') || 'no pages'}`)
          const outputPath = fileURLToPath(new URL('./pagefind/', dir))
          const written = await index.writeFiles({ outputPath })
          if (written.errors.length)
            throw new Error(`Pagefind output failed: ${written.errors.join('; ')}`)
          await prepareSearchRuntime(outputPath)
          try {
            await writeHanIndexes(outputPath)
          } catch {
            logger.warn('Chinese search will scan all fragments. Could not generate Han indexes.')
          }
        } finally {
          await pagefind.close()
        }
      }
    }
  }
}
