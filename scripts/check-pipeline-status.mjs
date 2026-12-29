import { pathToFileURL } from 'node:url'

// Make every skip an explicit policy decision, including partial reruns.
export function failures(needs, { event, draft }) {
  const required = ['workflow-lint', 'quality']
  if (event === 'pull_request') required.push('version-check')
  if (event === 'push') required.push('release-preflight', 'publish')
  if (event !== 'schedule' && !(event === 'pull_request' && draft)) required.push('test')
  const jobs = new Set([...required, ...Object.keys(needs)])
  const failed = []
  for (const name of jobs) {
    const result = needs[name]?.result
    if (result === 'success' || (result === 'skipped' && !required.includes(name))) continue
    failed.push(`${name} (${result ?? 'missing'})`)
  }
  return failed
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const needs = JSON.parse(process.env.NEEDS_JSON)
  const event = process.env.GITHUB_EVENT_NAME
  const draft = process.env.DRAFT === 'true'
  for (const [name, job] of Object.entries(needs)) console.log(`${name}: ${job.result}`)
  const failed = failures(needs, { event, draft })
  if (failed.length) {
    console.error(`::error::Jobs that did not succeed: ${failed.join(', ')}`)
    console.log(
      'Check the failed jobs and their annotations. Only confirmed hosted runner acquisition failures qualify for automatic retry (three attempts total).'
    )
    process.exitCode = 1
  } else if (needs.test.result === 'skipped') {
    console.log(
      event === 'schedule'
        ? '::notice::Scheduled audit and quality checks only.'
        : '::notice::Draft checks only. Mark ready for review to run the full matrix.'
    )
  }
}
