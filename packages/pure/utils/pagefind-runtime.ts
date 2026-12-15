import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Pagefind 1.5.2 logs a missing index/filter chunk and continues with a partial
// index. The public API then returns a successful (possibly empty) search.
// Keep the workaround confined to the generated browser and worker bundles.
// Recheck the upstream behavior before applying it to another format.
export function surfaceSearchErrors(source: string) {
  if (!source.startsWith('const pagefind_version="1.5.2";'))
    throw new Error('Check Pagefind error handling before upgrading its runtime')

  function replaceOnce(pattern: RegExp, replacement: string) {
    if (source.match(pattern)?.length !== 1) throw new Error('Unexpected Pagefind runtime')
    source = source.replace(pattern, replacement)
  }

  replaceOnce(
    /queued\.resolve\(await fetch\(queued\.input\)\);/g,
    'const response=await fetch(queued.input,{signal:AbortSignal.timeout?.(8000)});' +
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
  return source
}

export async function prepareSearchRuntime(dir: string) {
  for (const name of ['pagefind.js', 'pagefind-worker.js']) {
    const path = join(dir, name)
    await writeFile(path, surfaceSearchErrors(await readFile(path, 'utf8')))
  }
}
