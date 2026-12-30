import { readFileSync } from 'node:fs'
import { describe, expect, test } from '../src/test-adapter.mjs'
import { listJobs, recover } from '../scripts/rerun-unacquired.mjs'

function evidence(file) {
  return readFileSync(new URL(`../dev/log/issues/93/pulls/94/${file}`, import.meta.url), 'utf8')
}

function replay() {
  const run = JSON.parse(evidence('run.json'))
  const jobs = evidence('jobs.jsonl')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  jobs[0] = JSON.parse(evidence('missed-job.json'))
  const annotations = new Map(jobs.map((job) => [job.id, JSON.parse(evidence(`${job.id}.json`))]))
  const current = { ...run }
  const latest = [run]
  const posts = []
  async function request(method, path) {
    if (method === 'POST') return posts.push(path)
    if (path.includes('/jobs?')) return { total_count: jobs.length, jobs }
    if (path.includes('/annotations?')) return annotations.get(Number(path.split('/')[5]))
    if (path.includes('/runs?')) return { workflow_runs: latest }
    return current
  }
  const retry = () => recover({ run, repository: 'link-foundation/use-m', request, log: () => {} })
  return { run, current, latest, jobs, posts, retry, annotations }
}

describe('hosted runner recovery', () => {
  test('replays the cancelled Bun job and dependent gate from the issue 93 attempt', async () => {
    const fixture = replay()
    expect(await fixture.retry()).toBe(true)
    expect(fixture.posts).toEqual(['/repos/link-foundation/use-m/actions/runs/52531879640/rerun-failed-jobs'])
  })

  test('never guesses from a cancellation, missing data, or assigned runner', async () => {
    for (const patch of [
      { runner_name: 'assigned' },
      { runner_id: 123 },
      { runner_name: undefined },
      { steps: undefined },
      { steps: [{}] },
      { conclusion: 'timed_out' },
      { check_run_url: '' }
    ]) {
      const fixture = replay()
      Object.assign(fixture.jobs[0], patch)
      expect(await fixture.retry()).toBe(false)
    }
    const fixture = replay()
    fixture.annotations.get(fixture.jobs[0].id).shift()
    expect(await fixture.retry()).toBe(false)
  })

  test('never retries independent failures, including a broken gate', async () => {
    for (const mutate of [
      (f) => f.jobs.push({ id: 1, name: 'test', conclusion: 'failure', steps: [{}] }),
      (f) => {
        f.jobs[1].steps[1].name = 'Checkout code'
      },
      (f) => f.annotations.get(f.jobs[1].id).pop(),
      (f) => {
        f.run.run_attempt = 3
      },
      (f) => {
        f.current.run_attempt = 2
      },
      (f) => {
        f.current.status = 'in_progress'
      },
      (f) => {
        f.current.head_sha = 'other'
      },
      (f) => f.latest.pop(),
      (f) => {
        f.latest[0] = { id: f.run.id + 1 }
      },
      (f) => {
        f.latest[0] = { id: f.run.id - 1 }
      },
      (f) => {
        f.run.path = '.github/workflows/other.yml'
      }
    ]) {
      const fixture = replay()
      mutate(fixture)
      expect(await fixture.retry()).toBe(false)
      expect(fixture.posts).toEqual([])
    }
  })

  test('validates every page before deciding to retry', async () => {
    const jobs = Array.from({ length: 101 }, (_, id) => ({ id: id + 1 }))
    const request = async (_, path) => ({
      total_count: jobs.length,
      jobs: path.endsWith('page=1') ? jobs.slice(0, 100) : jobs.slice(100)
    })
    expect(await listJobs(request, 'jobs')).toEqual(jobs)
    jobs[100] = jobs[0]
    await expect(listJobs(request, 'jobs')).rejects.toThrow('duplicate')
    await expect(listJobs(async () => ({ total_count: 2, jobs: [{}] }), 'jobs')).rejects.toThrow('Incomplete')
  })
})
