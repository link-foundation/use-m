// Cheap whole-tree checks shared by CI and the optional Git hook.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { checkPublishablePackages } from './check-publishable-packages.mjs'

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const code = tracked.filter((file) => /\.[cm]?js$/.test(file) && !/^(dev\/log|docs\/case-studies)\//.test(file))
if (!code.length) throw new Error('No JavaScript files found')
for (const file of code) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' })
  // Root bundles embed semver. source-build.test.mjs checks them byte for byte.
  if (!/^use\.[cm]?js$/.test(file) && readFileSync(file, 'utf8').split('\n').length > 1501) {
    throw new Error(`${file} exceeds 1500 lines`)
  }
}
console.log(`Checked ${code.length} JavaScript files`)
checkPublishablePackages()

const headings = {
  'README.md': ['Compatibility', 'How it works', 'Usage', 'License'],
  'CONTRIBUTING.md': ['Testing', 'Submitting Changes'],
  'EXAMPLES.md': ['Load two versions in one script'],
  'CHANGELOG.md': ['[Unreleased]']
}
for (const [file, required] of Object.entries(headings)) {
  const text = readFileSync(file, 'utf8')
  const lines = text.split(/\r?\n/)
  if (lines.length > 2501) throw new Error(`${file} exceeds 2500 lines`)
  for (const title of required) {
    if (!lines.includes(`## ${title}`)) throw new Error(`${file} lacks ${title}`)
  }
  for (const [, link] of text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
    if (!/^[a-z]+:/i.test(link) && !existsSync(link)) throw new Error(`${file} has a broken link to ${link}`)
  }
}

const manifest = JSON.parse(readFileSync('package.json'))
const lock = JSON.parse(readFileSync('package-lock.json'))
if (manifest.version !== lock.version || manifest.version !== lock.packages[''].version) {
  throw new Error('Synchronize the package and lockfile versions')
}
