// Adapted from js-ai-driven-development-pipeline-template@454b633 (Unlicense).
// Read only GitHub's attempt and check metadata, never logs or PR artifacts.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const acquisition = /^The job was not acquired by Runner of type hosted even after multiple attempts\.?$/i
const gateStep = 'Fail when a required job did not succeed'

export async function listJobs(request, path) {
  const jobs = new Map()
  let total
  for (let page = 1; ; page++) {
    const { total_count: count, jobs: batch } = await request('GET', `${path}?per_page=100&page=${page}`)
    total ??= count
    if (
      !Number.isSafeInteger(total) ||
      total <= 0 ||
      count !== total ||
      !Array.isArray(batch) ||
      batch.length !== Math.min(100, total - jobs.size)
    ) {
      throw new Error('Incomplete job inventory')
    }
    for (const job of batch) {
      if (!Number.isSafeInteger(job.id) || jobs.has(job.id)) throw new Error('Invalid or duplicate job ID')
      jobs.set(job.id, job)
    }
    if (jobs.size === total) return [...jobs.values()]
  }
}

async function hasAnnotation(request, root, job, pattern) {
  const id = job.check_run_url?.match(/\/check-runs\/(\d+)$/)?.[1]
  if (!id || Number(id) !== job.id) return false
  for (let page = 1; ; page++) {
    const rows = await request('GET', `${root}/check-runs/${id}/annotations?per_page=100&page=${page}`)
    if (!Array.isArray(rows)) throw new Error('Missing check annotations')
    if (rows.some((row) => row.annotation_level === 'failure' && pattern.test(row.message?.trim()))) return true
    if (rows.length < 100) return false
  }
}

function neverStarted(job) {
  return (
    ['cancelled', 'failure', 'abandoned'].includes(job.conclusion) &&
    [null, ''].includes(job.runner_name) &&
    [null, 0].includes(job.runner_id) &&
    Array.isArray(job.steps) &&
    job.steps.length === 0
  )
}

function failedGate(job) {
  if (job.name !== 'Pipeline status' || job.conclusion !== 'failure' || !Array.isArray(job.steps)) return false
  const failed = job.steps.filter((step) => !['success', 'skipped'].includes(step.conclusion))
  return failed.length === 1 && failed[0].name === gateStep && failed[0].conclusion === 'failure'
}

// Only a failure of the aggregate verdict itself is a consequence of the
// missing runner. An independent checkout, test or publish failure must stand.
export async function recover({ run, repository, request, log = console.log }) {
  const skip = (reason) => {
    log(`No retry: ${reason}`)
    return false
  }
  if (
    run?.path !== '.github/workflows/release.yml' ||
    run.name !== 'CI/CD' ||
    !['push', 'pull_request', 'workflow_dispatch'].includes(run.event) ||
    !run.head_branch ||
    !run.head_sha ||
    !Number.isSafeInteger(run.workflow_id) ||
    !Number.isSafeInteger(run.id) ||
    ![1, 2].includes(run.run_attempt) ||
    run.status !== 'completed' ||
    run.conclusion !== 'failure'
  )
    return skip('ineligible run or attempt')

  const root = `/repos/${repository}`
  const path = `${root}/actions/runs/${run.id}`
  const jobs = await listJobs(request, `${path}/attempts/${run.run_attempt}/jobs`)
  const missed = []
  for (const job of jobs) {
    if (['success', 'skipped'].includes(job.conclusion)) continue
    if (neverStarted(job) && (await hasAnnotation(request, root, job, acquisition))) {
      missed.push(job.name)
    } else if (!failedGate(job) || !(await hasAnnotation(request, root, job, /^Jobs that did not succeed: /))) {
      return skip(`job ${job.id} has an independent or unexplained failure`)
    }
  }
  if (!missed.length) return skip('no confirmed runner acquisition failure')

  // Require positive evidence immediately before the single, non-retried POST.
  const query = new URLSearchParams({ branch: run.head_branch, event: run.event, per_page: '1' })
  const recent = await request('GET', `${root}/actions/workflows/${run.workflow_id}/runs?${query}`)
  if (recent.workflow_runs?.[0]?.id !== run.id) return skip('cannot confirm latest run')
  const current = await request('GET', path)
  if (
    current.status !== 'completed' ||
    current.conclusion !== 'failure' ||
    current.run_attempt !== run.run_attempt ||
    current.head_sha !== run.head_sha ||
    current.id !== run.id
  )
    return skip('run changed')
  log(
    `Run ${run.id}, attempt ${run.run_attempt}: no runner for ${JSON.stringify(missed)}. Requesting failed jobs and dependents.`
  )
  await request('POST', `${path}/rerun-failed-jobs`)
  return true
}

async function request(method, path) {
  const read = method === 'GET'
  for (let attempt = 1; ; attempt++) {
    if (process.env.CI_RECOVERY_VERBOSE === '1') console.log(`${method} ${path} (attempt ${attempt})`)
    const response = await fetch(process.env.GITHUB_API_URL + path, {
      method,
      headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15000)
    }).catch((error) => {
      if (!read || attempt >= 3) throw error
    })
    if (response?.ok) return read ? response.json() : undefined
    if (!read || attempt >= 3 || (response && response.status !== 429 && response.status < 500)) {
      throw new Error(`${method} ${path} failed (HTTP ${response.status})`)
    }
    await sleep(500 * attempt)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { workflow_run: run } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  await recover({ run, repository: process.env.GITHUB_REPOSITORY, request })
}
