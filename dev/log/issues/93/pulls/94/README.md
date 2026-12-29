# CI incident on 29 December 2026

[Issue 93](https://github.com/link-foundation/use-m/issues/93) identified [one failed main run](https://github.com/link-foundation/use-m/actions/runs/52531879640). [PR 94](https://github.com/link-foundation/use-m/pull/94) contains the investigation, changes, tests and release preparation. The issue had no sub-issues or additional comments when collected.

## Sequence of events in UTC

| Time | Observation |
| --- | --- |
| 21 Nov 03:20 | Earlier run 44860603533 correctly stopped an already released 8.18.1 (aggregate log line 13215). The 03:32 run succeeded. See main.json and the November archive. |
| 29 Dec 13:34:39 | PR 87 merged as dbd66e7 with version 8.18.3. |
| 13:34:44–45 | Push run 52531879640 started. GitHub recorded a start time for macOS Bun job 162527160304 even though it assigned no runner. |
| 13:34:55–14:07:39 | Workflow lint and 14 matrix jobs passed. The final successful macOS job waited over 30 minutes before executing. |
| 14:09:40 | GitHub cancelled the Bun job after 34 minutes 55 seconds. Two capacity notices identify the macOS ARM64 pool. The failure annotation says the hosted runner could not acquire the job. |
| 14:09:40–14:10:49 | The matrix reported `abandoned`. Publication skipped. The status gate failed at lines 66–67 of `0_Pipeline status.txt` in the archive. Version validation was PR-only and skipped as designed. |
| 15:47:59–15:49:43 | Issue 93 opened and the prepared PR ran the old workflow. Its five macOS jobs queued again. The superseded run 52556590406 was cancelled manually. |

## Evidence and reproduction

The numbered ZIP files contain GitHub's available job and system logs. The Actions API archive preserves the other jobs even when `gh run view 52531879640 --log` stops with `log not found: 162527160304`. There is no Bun log for a job that executed zero steps. The same download limitation applied to the cancelled PR run. The TSV gives the incident's job times. The two annotation files are named after the job IDs. See run.txt for the overall annotations, attempt.json for all 19 job summaries and missed-job.json for the full runner fields. Filtering the incident's actual log commands for warning and error annotations found the two gate errors. Echoed script text and negative test names are not additional failures. The raw logs also reveal three problems outside the annotation list.

| Raw log evidence in 52531879640.zip | Cause and fix | Regression check |
| --- | --- | --- |
| Deno Windows, line 1730, DEP0190 | Without npm_execpath the fixture tests passed arguments through a Windows shell. Call npm-cli.js with Node in both module formats. | Both package-publication suites use a temporary path containing spaces and an ampersand. |
| Deno on all platforms, ignored build scripts | Literal browser imports and bare test tools caused Deno to resolve the entire package manifest. Load browser dependencies dynamically on Node and Bun and map esbuild and command-stream to their locked versions. Keep Deno's native npm fallback and avoid a redundant Chromium download. | Run the three browser suites on all runtimes and inspect Deno's preparation log. |
| Deno Windows line 1959, Node Windows lines 302 and 305, Linux lines 302, 306, 311 and 1210 | Eight concurrent saves competed for two immutable keys. Share the restore key and let only the Node 24 push job write on each platform. | Workflow policy tests enforce the single writer and a cache miss. |

A cold-cache check of [PR run 52561461515](https://github.com/link-foundation/use-m/actions/runs/52561461515/job/162629817101) showed that changing browser imports alone still triggered the Puppeteer lifecycle warning. In an empty DENO_DIR, prepare only tests/source-build.test.mjs and tests/relative-paths.integration.test.mjs with `deno test --no-run`, then run `deno test --no-run --cached-only` on the entire graph. With the two explicit imports all 44 test modules check. Removing the mapping or restoring the literal browser imports makes the second command request the unrelated @babel/preset-env. See deno-graph.log and tests/test-runner-config.test.mjs.

Reproduce offline with `npm ci` on Node 24 and `npm run check:ci`. The recovery test replays run.json, the two exceptional jobs in jobs.jsonl, missed-job.json and the annotation files through a fake Actions API. The original pipeline stopped with the gate failure and had no recovery handler. The new handler requests exactly one rerun of failed jobs and their dependents. Mutating runner fields, failure type, annotations, inventory, attempt or latest run verifies when it must abstain. No live retry of a publish-capable historical push is needed.

## Requirements, causes and decisions

| Requirement | Finding and solution | Verification |
| --- | --- | --- |
| Investigate all failures, warnings and misleading results | The scheduler exhausted its acquisition attempts before checkout. A longer test timeout or another Bun invocation cannot reach this failure. Pin the OS images, use Intel for portable Mac tests, switch to ARM on the first bot retry, and allow at most three total attempts. A remaining failure stays visible. | Incident fixture and tests/runner-recovery.test.mjs. The [runner images list](https://github.com/actions/runner-images#available-images) documents the pools. [Upstream capacity report](https://github.com/actions/runner-images/issues/15291) covers the same symptom. |
| Prevent false passes and unnecessary retries | The old status gate allowed every skip. Require results by event, keep independent failures red and retry preparation only for Deno network imports. Verify every page of jobs, runner identity, exact acquisition annotation and latest attempt before acting. | tests/release-workflow-policy.test.mjs covers status dependencies, omissions, skips, publishing and Deno. Recovery tests include independent gate and test failures. |
| Check the entire project and release path | A production-only npm audit missed build dependencies including semver embedded in six bundles. The baseline lock reported 18 affected entries (2 critical, 14 high, 2 moderate). Upgrade semver and Puppeteer, refresh locks, regenerate bundles and install with Node 24 before selecting each runtime. | audit-before.json, audit-after.json and audit-example.json. Both npm locks returned zero findings after remediation. tests/source-build.test.mjs compares generated files. |
| Prevent release errors | Unknown registry responses could lead to tagging the checkout and an empty document could look fully repaired. Bound reads, verify metadata, and handle an already staged npm upload by waiting for registry visibility. Keep duplicate releases and unverified states as errors. | tests/npm-release.test.mjs, workflow policy tests, package and tarball checks. Version 8.18.4 is prepared for the normal main push. |
| Compare every file with the JavaScript template and report shared defects | comparison.tsv compares Git blob IDs at main dbd66e7 and [template 454b633](https://github.com/link-foundation/js-ai-driven-development-pipeline-template/tree/454b633e495d842b9911106d26b712f3a43e50f6). The two tree files contain 378 and 584 paths. Twelve paths overlap and one is identical. template-ci.tsv maps workflows, actions, configuration and scripts to local controls or scope exclusions. | [Template report with reproduction, mitigation and code change](https://github.com/link-foundation/js-ai-driven-development-pipeline-template/issues/408#issuecomment-8191472424). Also considered template issues [403](https://github.com/link-foundation/js-ai-driven-development-pipeline-template/issues/403), [407](https://github.com/link-foundation/js-ai-driven-development-pipeline-template/issues/407) and [410](https://github.com/link-foundation/js-ai-driven-development-pipeline-template/issues/410). |
| Follow the linked guidance in a single PR | Use the controls below in the existing npm workflow and a separate privileged recovery workflow. No other language template was requested. | PR 94 checks the merge revision. Publishing and automatic recovery are restricted to their real events. |

## Applying the [17 pipeline practices](https://github.com/link-assistant/hive-mind/blob/0076dd113f08b9036d262848cfa8843a9ef8ba85/docs/CI-CD-BEST-PRACTICES.md)

- **1, 5, 7**. Draft updates run cheap checks first. Ready PRs and later changes to them test the full merge result after verifying main ancestry. This is one package and every merge publishes. Full main checks avoid losing a prior failure through a narrow path filter. Manual runs only test.
- **2–4, 8, 11, 12**. Check tracked JavaScript syntax, source size, key document headings and local paths. Use [Biome](https://biomejs.dev/) for correctness rules and formatting of new CI helpers, an opt-in pre-commit hook and [Gitleaks](https://github.com/gitleaks/gitleaks) for secret detection. Deterministic tests own generated bundles. Archived evidence stays outside formatting and external link checks.
- **6, 9, 10, 16**. Preserve CONTRIBUTING's reviewed version and changelog in the PR. Automated changeset commits to main would bypass that process. Check the npm version on PRs. Check the [OIDC package exchange](https://api-docs.npmjs.com/) on pushes and discard its token, serialize publication, verify the registry and retain historical release repair. The exchange verifies the package mapping. [Direct publish permission](https://docs.npmjs.com/trusted-publishers/) remains a separate npm setting. No secrets or publishing on PRs.
- **13–15**. There are no container images to build. Run the native OS matrix, actionlint with ShellCheck and zizmor, scheduled and per-change npm audits, pack size and entry checks. Audit the entire dependency tree at high severity and the runtime tree at low.
- **17**. [GitHub's rerun endpoint](https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run) includes dependent jobs. A step retry library cannot start a runner. Use the [default branch workflow_run handler](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run) with no PR checkout, cache or artifacts. Only read requests can retry on transient errors. The write is sent once. CI_RECOVERY_VERBOSE and NPM_RELEASE_VERBOSE enable additional diagnostics when set to 1. The live handler becomes available on the default branch after merge.

## Follow-up on PR 94 at 30b1538

The seven PR runs through 16:37 UTC are listed in [pr-runs.json](pr-runs.json). The numbered ZIPs include the available GitHub logs for the cancelled attempts and the intervening passes. In 52561461515, 52562472566 and 52565597818, the public macOS x64 npm cache key is replaced by a label. Gitleaks matched 44 occurrences of the lockfile hash as generic API keys. No job output lines were removed. The full key is reproducible from the workflow and package-lock.json. The scan rules are unchanged.

| UTC on 29 December | Evidence |
| --- | --- |
| 16:20:46 | [Run 52562472566](https://github.com/link-foundation/use-m/actions/runs/52562472566) passed all 15 matrix jobs on 39b3fec. |
| 16:37:17–28 | The session log commit triggered [52565597818](https://github.com/link-foundation/use-m/actions/runs/52565597818) with the same workflow and dependencies. |
| 16:42:29–16:43:35 | [Bun on Intel macOS](https://github.com/link-foundation/use-m/actions/runs/52565597818/job/162644173417) ran on runner 1000464444. Lines 191 and 194 of `12_Test on bun (macos-26-intel).txt` show downloads enabled and 454 packages installed. |
| 16:44:07–16:45:48 | Lines 399, 430 and 561 report missing Chrome 155.0.8059.39 at launch. Lines 1286–1291 show failures in built-ins, relative paths and esm.sh polyfills alongside 699 passes. |
| 16:50:11 | Line 191 of `0_Pipeline status.txt` correctly reports `test (failure)`. The other 14 matrix jobs passed. The aggregate CLI log has the browser errors at lines 1718, 1749 and 1880 and the status error at 11220. See [job inventory](52565597818.tsv), [test annotations](162644173417.json) and [gate annotations](162651841059.json). |

### Root cause and reproduction

The workflow used a successful npm install as evidence of a usable Chrome. [Puppeteer 25.13.0's installer](https://github.com/puppeteer/puppeteer/blob/puppeteer-v25.13.0/packages/puppeteer/install.mjs) catches download errors and exits successfully by design ([upstream change](https://github.com/puppeteer/puppeteer/pull/15319)). npm hides that output. The runner log cannot distinguish a failed transfer from a partial extraction or another cache problem. This was an assigned runner with real test failures, so replaying the job through the acquisition handler would be incorrect.

The [upstream report and offline reproduction](https://github.com/puppeteer/puppeteer/issues/15318#issuecomment-8193121105) simulate a partial cache by creating the pinned build directory without its executable. With that fixture, postinstall returned 0 and the explicit installer returned 1. The Chrome policy test failed on the old workflow because it had no preparation step. The test now checks ordering, and two additional cases simulate an installer that reports success without an executable and repeated download failures.

### Decision and verification

[setup-chrome](https://github.com/browser-actions/setup-chrome) can provision a specified version, but would need to track the Puppeteer pin separately. A system Chrome can also drift. Use [Puppeteer's own CLI](https://pptr.dev/guides/installation) from the installed package. Skip implicit downloads, install just Chrome under Node 24, check the executable and set `PUPPETEER_EXECUTABLE_PATH` for all three suites. Each retry gets a fresh runner temp directory so an interrupted extraction cannot poison the next attempt. The third failure stops the job. Tests still run once. Installer errors go to the job log. Set `CI_CHROME_VERBOSE=1` for cache and platform details.

The change applies to all 12 Node and Bun combinations, including the alternate macOS pool. Deno does not launch browsers. The template remains at 454b633 and has no Puppeteer installation in its workflows or scripts. The linked pipeline guidance was unchanged. Local checks passed for all 51 focused Jest tests, 23 Bun policy tests, 23 Deno policy steps, actionlint, zizmor and the archive scan.
