import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function protectedPath(path, rules) {
  return rules.some(rule => rule.endsWith('/') ? path.startsWith(rule) : path === rule)
}

function parsePolicy(data) {
  for (const key of ['requiredChecks', 'protectedPaths']) {
    const values = data?.[key]
    if (!Array.isArray(values) || values.length === 0 ||
        values.some(value => typeof value !== 'string' || value.length === 0) ||
        new Set(values).size !== values.length) {
      throw new Error(`Invalid base policy: ${key} must list unique non-empty strings`)
    }
  }
  return data
}

export function auditSnapshot({ head, policy, changedPaths, evidence }) {
  const problems = []
  const alert = (code, detail) => problems.push({ code, detail })
  for (const path of changedPaths) {
    if (protectedPath(path, policy.protectedPaths)) alert('protected_path_changed', path)
  }

  if (evidence?.head !== head) alert('snapshot_head_mismatch', 'CI and review evidence must identify this commit')
  const checks = Array.isArray(evidence?.checks) ? evidence.checks : []
  for (const name of policy.requiredChecks) {
    const current = checks.filter(check => check?.name === name && check?.head === head)
    if (current.length !== 1) {
      alert(current.length ? 'check_ambiguous' : 'check_missing', name)
    } else if (current[0].status !== 'completed' || current[0].conclusion !== 'success') {
      alert('check_not_successful', name)
    }
  }

  const review = evidence?.review
  if (!review || review.provider !== 'qodo') {
    alert('qodo_review_missing', 'Need structured Qodo review evidence')
  } else {
    if (review.head !== head) alert('qodo_review_head_mismatch', 'Reviewed commit differs from the current commit')
    if (review.status !== 'completed') alert('qodo_review_incomplete', String(review.status ?? 'missing'))
    if (typeof review.completedAt !== 'string' || !Number.isFinite(Date.parse(review.completedAt))) {
      alert('qodo_review_completion_unverified', 'Completion timestamp missing or invalid')
    }
  }

  return {
    head,
    status: problems.length ? 'BLOCKED' : 'CONSISTENT_PENDING_SOURCE_VERIFICATION',
    evidenceSource: 'supplied_json_unverified',
    mergeAuthorized: false,
    problems,
  }
}

export function auditRepository({ repo, base, evidencePath }) {
  if (!/^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(base)) {
    throw new Error('Supply the full protected base commit ID')
  }
  const head = git(repo, 'rev-parse', 'HEAD').trim()
  git(repo, 'merge-base', '--is-ancestor', base, head)
  const policy = parsePolicy(JSON.parse(git(repo, 'show', `${base}:gate-policy.json`)))
  const changedPaths = git(repo, 'diff', '--name-only', '--no-renames', '-z', base, head)
    .split('\0').filter(Boolean)
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'))
  return auditSnapshot({ head, policy, changedPaths, evidence })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [repo, base, evidencePath, ...extra] = process.argv.slice(2)
    if (!repo || !base || !evidencePath || extra.length) {
      throw new Error('Usage: node gate.mjs <repo> <full protected base commit ID> <evidence.json>')
    }
    const report = auditRepository({ repo, base, evidencePath })
    console.log(JSON.stringify(report, null, 2))
    process.exitCode = report.status === 'BLOCKED' ? 1 : 0
  } catch (error) {
    console.error(JSON.stringify({ status: 'AUDIT_ERROR', message: error.message }))
    process.exitCode = 2
  }
}
