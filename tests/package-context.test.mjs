import { spawnSync } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test, expect } from '../src/test-adapter.mjs'
import { makeUse } from '../use.mjs'

describe('shared package contexts (#28)', () => {
  test('rejects unsafe names, non-exact pins and conflicting requests before installing', async () => {
    for (const packages of [{}, [], { '../escape': '1.0.0' }, { x: 'latest' }, { x: 'file:.' }]) {
      await expect(makeUse({ packages, specifierResolver: 'npm' })).rejects.toThrow(/package/)
    }
    const packages = { '@scope/peer': '1.0.0' }
    const use = await makeUse({ packages, specifierResolver: 'npm' })
    packages['@scope/peer'] = '2.0.0'
    await expect(use('@scope/peer@2.0.0/sub')).rejects.toThrow(/conflicts/)
    await expect(use('@scope/peer@latest')).rejects.toThrow(/conflicts/)
    await expect(use('@scope/peer/../renderer')).rejects.toThrow(/cannot leave/)
    expect(typeof (await use('node:path')).join).toBe('function')
    await expect(makeUse({ packages, specifierResolver: 'esm' })).rejects.toThrow(/npm, bun or denoNpm/)
  })

  test('pins scoped npm: URLs including subpaths and leaves unrelated requests alone', async () => {
    const use = await makeUse({
      packages: { '@scope/peer': '1.0.0' },
      specifierResolver: 'denoNpm',
      import: url => url,
    })
    expect(await use('@scope/peer/entry')).toBe('npm:@scope/peer@1.0.0/entry')
    expect(await use('other@2.0.0')).toBe('npm:other@2.0.0')
  })

  test('co-installs arbitrary packages once, retries failures and isolates different pins', async () => {
    // Deno uses native npm: URLs and cannot require peers from a fake node_modules.
    if (typeof Deno !== 'undefined') return
    const root = await mkdtemp(path.join(tmpdir(), 'use-m-context-'))
    try {
      const npm = path.join(root, 'npm')
      const log = path.join(root, 'calls')
      await writeFile(npm, `#!/usr/bin/env node
const fs = require('node:fs')
const { dependencies } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
fs.appendFileSync(process.env.TEST_CALLS, JSON.stringify(dependencies) + '\\n')
if (process.env.TEST_FAIL) process.exit(1)
for (const [name, version] of Object.entries(dependencies)) {
  const dir = 'node_modules/' + name
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/package.json', JSON.stringify({ name, version, main: 'index.cjs', exports: { '.': './index.cjs', './entry': './index.cjs' } }))
  fs.writeFileSync(dir + '/index.cjs', name === 'renderer'
    ? "module.exports = require('@scope/peer')"
    : 'module.exports = { version: ' + JSON.stringify(version) + ' }')
}
`)
      await chmod(npm, 0o755)
      await writeFile(npm + '.cmd', '@echo off\r\nnode "%~dp0npm" %*\r\n')
      const env = { ...process.env, PATH: root + path.delimiter + process.env.PATH,
        XDG_CACHE_HOME: root, TEST_CALLS: log, TEST_FAIL: '1' }
      const packages = { renderer: '2.0.0', '@scope/peer': '1.0.0' }
      const options = { specifierResolver: 'npm', packages, env }
      const use = await makeUse(options)
      await expect(use('renderer')).rejects.toThrow(/install package context/)
      delete env.TEST_FAIL
      const [peer, renderer] = await Promise.all([use('@scope/peer'), use('renderer@2.0.0/entry')])
      expect(renderer.default ?? renderer).toBe(peer.default ?? peer)
      expect(peer.version).toBe('1.0.0')
      const cjs = createRequire(import.meta.url)('../use.cjs')
      const another = await cjs.makeUse({ ...options, packages: { '@scope/peer': '1.0.0', renderer: '2.0.0' } })
      expect((await another('renderer')).version).toBe('1.0.0')
      const changed = { ...packages, '@scope/peer': '1.0.1' }
      const second = await makeUse({ ...options, packages: changed })
      expect((await second('renderer')).version).toBe('1.0.1')
      expect((await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse)).toEqual([packages, packages, changed])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  // Use the native module loader for CommonJS interop and Ink's top-level await.
  for (const [example, output] of [
    ['react/node-example.mjs', '<h1>Hello from React with use-m!</h1>'],
    ['ink/cli-example.mjs', 'Hello from Ink with use-m!'],
  ]) {
    test(`renders ${example} with real hooks`, () => {
      const file = fileURLToPath(new URL('../examples/' + example, import.meta.url))
      const args = typeof Deno === 'undefined' ? [file] : ['run', '--allow-all', file]
      const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 120000 })
      if (result.status !== 0) throw new Error(String(result.error || result.stderr))
      expect(result.stdout).toContain(output)
      expect(result.stderr).not.toContain('Invalid hook call')
    }, 125000)
  }
})
