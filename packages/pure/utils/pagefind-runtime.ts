import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Pagefind 1.5.2 logs a missing index/filter chunk and continues with a partial
// index. The public API then returns a successful (possibly empty) search.
// Keep the workaround confined to the generated browser and worker bundles.
// Recheck the upstream behavior before applying it to another format.
export function surfaceSearchErrors(source: string, main = true) {
  if (!source.startsWith('const pagefind_version="1.5.2";'))
    throw new Error('Check Pagefind error handling before upgrading its runtime')

  function replaceOnce(pattern: RegExp, replacement: string) {
    if (source.match(pattern)?.length !== 1) throw new Error('Unexpected Pagefind runtime')
    source = source.replace(pattern, replacement)
  }

  // Only a replacement index should bypass cached error responses. Carry
  // the flag to its worker without changing the URL of any index shard.
  const origin = main ? 'import.meta.url' : 'self.location.href'
  const retry = `new URL(${origin}).searchParams.has("retry")`
  if (main)
    replaceOnce(/\x60\$\{basePath\}pagefind-worker\.js\x60/g, '$&+(' + retry + '?"?retry=1":"")')
  replaceOnce(
    /queued\.resolve\(await fetch\(queued\.input\)\);/g,
    'const response=await fetch(queued.input,{signal:AbortSignal.timeout?.(8000),cache:' +
      retry +
      '?"reload":"default"});' +
      'if(!response.ok)throw new Error("Pagefind resource unavailable");queued.resolve(response);'
  )
  replaceOnce(
    /catch\(e\)\{console\.error\(`Failed to load the index chunk [^`]+`\);\}/g,
    'catch(e){throw e;}'
  )
  // getPtr() surfaces the saved initError to the calling search. The constructor
  // also starts init() without observing its rejection.
  if (!source.includes('if(this.initError){throw this.initError;}'))
    throw new Error('Unexpected Pagefind initialization')
  replaceOnce(/this\.init\(options2?\?\.language\)/g, '$&.catch(()=>{})')
  // A null query lists pages from metadata. Waiting for the empty prefix
  // downloads every word shard first. Remember those shards for the next
  // text query, even if it races the background preload (prefixes like "C"
  // can otherwise see fewer hits than they do after the original listing).
  if (!source.includes('let filter_only=term===null;'))
    throw new Error('Unexpected Pagefind listing logic')
  replaceOnce(
    /let index_array=JSON\.parse\(index_resp\);/g,
    '$&const pending=this.pendingWordChunks;' +
      'if(filter_only){this.pendingWordChunks=index_array;index_array=[]}' +
      'else if(pending?.length){index_array=[...new Set([...pending,...index_array])]}'
  )
  replaceOnce(
    /await Promise\.all\(\[\.\.\.chunks,\.\.\.filter_chunks\]\);/g,
    '$&if(pending&&pending===this.pendingWordChunks)this.pendingWordChunks=null;'
  )
  return source
}

export async function prepareSearchRuntime(dir: string) {
  for (const name of ['pagefind.js', 'pagefind-worker.js']) {
    const path = join(dir, name)
    await writeFile(path, surfaceSearchErrors(await readFile(path, 'utf8'), name === 'pagefind.js'))
  }
}
