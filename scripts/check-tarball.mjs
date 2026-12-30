// Validate npm pack's report before a release. A normal use-m archive is <1 MiB.
import { readFileSync } from 'node:fs'

const report = JSON.parse(readFileSync(0, 'utf8'))
const packs = Object.values(report)
const [pack] = packs
if (
  packs.length !== 1 ||
  pack?.name !== 'use-m' ||
  !Number.isSafeInteger(pack.size) ||
  pack.size <= 0 ||
  !Array.isArray(pack.files)
)
  throw new Error('Invalid npm pack report')

if (pack.size > 5 * 1024 * 1024) {
  console.error(pack.files.sort((a, b) => b.size - a.size).slice(0, 5))
  throw new Error('Package exceeds 5 MiB. Check the largest files above.')
}
for (const path of ['use.js', 'use.mjs', 'use.cjs', 'src/cli.mjs', 'package.json']) {
  if (!pack.files.some((file) => file.path === path && file.size > 0)) throw new Error(`Missing ${path} in package`)
}
console.log(`${pack.name}@${pack.version}: ${pack.size} bytes`)
