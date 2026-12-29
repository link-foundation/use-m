const { pathToFileURL } = require('node:url')
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const npm = require('./fixture-npm.cjs')
const { createRequire } = require('node:module')
const { describe, test, expect } = require('../src/test-adapter.cjs')

const rootDir = path.resolve(__dirname, '..')

const fixtures = ['library-limited-exports', 'library-with-exports', 'library-without-exports']

describe('package publication policy', () => {
  test('keeps only the root use-m manifest publishable', async () => {
    const { checkPublishablePackages } = await import('../scripts/check-publishable-packages.mjs')
    expect(checkPublishablePackages()).toEqual([{ path: 'package.json', name: 'use-m' }])
  })

  test('rejects a newly publishable nested package', async () => {
    const { checkPublishablePackages } = await import('../scripts/check-publishable-packages.mjs')
    const directory = mkdtempSync(path.join(tmpdir(), 'use-m-policy-'))
    try {
      writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'use-m', version: '1.0.0' }))
      expect(checkPublishablePackages(directory)).toEqual([{ path: 'package.json', name: 'use-m' }])
      mkdirSync(path.join(directory, 'fixture'))
      writeFileSync(path.join(directory, 'fixture', 'package.json'), JSON.stringify({ name: 'library-with-exports', version: '1.0.0' }))
      expect(() => checkPublishablePackages(directory)).toThrow('Only the root use-m package may be publishable')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test('installs private fixture tarballs and preserves their exports', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'use-m private & fixtures-'))
    try {
      writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ private: true }))
      const tarballs = fixtures.map(name => {
        const packed = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', directory], path.join(rootDir, 'bun-issues', name)))
        return path.join(directory, packed[0].filename)
      })
      npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', ...tarballs], directory)
      const requireFixture = createRequire(path.join(directory, 'package.json'))
      for (const name of fixtures) {
        const installed = path.join(directory, 'node_modules', name)
        const manifest = requireFixture(path.join(installed, 'package.json'))
        expect(manifest.private).toBe(true)
        const specifier = name === 'library-limited-exports' ? name : `${name}/test.cjs`
        expect(requireFixture(specifier).testCjs()).toContain('Hello from test.cjs')
        const esm = await import(pathToFileURL(path.join(installed, 'test.mjs')).href)
        expect(esm.testMjs()).toContain('Hello from test.mjs')
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }, 30000)
})
