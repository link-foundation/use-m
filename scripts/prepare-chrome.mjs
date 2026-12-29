// Puppeteer's postinstall can succeed after a failed browser download.
// Run its locked CLI under the tooling Node version on every platform.
import { execFileSync } from 'node:child_process'
import { accessSync, appendFileSync, constants, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

function installChrome() {
  const manifest = new URL(import.meta.resolve('puppeteer/package.json'))
  const { bin } = JSON.parse(readFileSync(manifest, 'utf8'))
  const cli = fileURLToPath(new URL(bin, manifest))
  // An interrupted extraction can leave an unusable build directory.
  const cache = mkdtempSync(join(process.env.RUNNER_TEMP, 'puppeteer-'))
  if (process.env.CI_CHROME_VERBOSE === '1')
    console.log(`Running ${cli} on ${process.platform}/${process.arch} in ${cache}`)
  const output = execFileSync(process.execPath, [cli, 'browsers', 'install', 'chrome', '--format={{path}}'], {
    env: { ...process.env, PUPPETEER_CACHE_DIR: cache },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit']
  })
  return output.trim().split(/\r?\n/).at(-1)
}

/** Retry browser preparation only. A successful install still needs a usable executable. */
export async function prepareChrome({ install = installChrome, wait = sleep, log = console.log } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const executable = install()
      if (!statSync(executable).isFile()) throw new Error(`Expected a Chrome executable at ${executable}`)
      accessSync(executable, constants.X_OK)
      return executable
    } catch (error) {
      if (attempt === 3) throw error
      log(`Chrome setup attempt ${attempt}/3 failed: ${error.message}. Retrying with a fresh cache.`)
      await wait(attempt * 5000)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const executable = await prepareChrome()
  console.log(`Verified Chrome at ${executable}`)
  appendFileSync(process.env.GITHUB_ENV, `PUPPETEER_EXECUTABLE_PATH=${executable}\n`)
}
