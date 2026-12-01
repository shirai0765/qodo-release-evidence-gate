import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { auditRepository, auditSnapshot } from './gate.mjs'

const head = 'a'.repeat(40)
const oldHead = 'b'.repeat(40)
const policy = { requiredChecks: ['trusted-oracle'], protectedPaths: ['gate-policy.json', '.github/workflows/', 'oracle/'] }

function evidenceFor(commit) {
  return {
    head: commit,
    checks: [{ name: 'trusted-oracle', head: commit, status: 'completed', conclusion: 'success' }],
    review: { provider: 'qodo', head: commit, status: 'completed', completedAt: '2026-12-02T02:00:00Z' },
  }
}

function run(evidence, changedPaths = []) {
  return auditSnapshot({ head, policy, changedPaths, evidence })
}

test('matching demo inputs still need independent evidence verification and human approval', () => {
  const result = run(evidenceFor(head))
  assert.equal(result.status, 'CONSISTENT_PENDING_SOURCE_VERIFICATION')
  assert.equal(result.mergeAuthorized, false)
  assert.deepEqual(result.problems, [])
})

test('a current SHA in the prose does not rescue a review of an older commit', () => {
  const evidence = evidenceFor(head)
  evidence.review.head = oldHead
  evidence.review.body = `Current PR is ${head}`
  assert.deepEqual(run(evidence).problems.map(p => p.code), ['qodo_review_head_mismatch'])
})

test('skipped reviews and missing completion timestamps both fail closed', () => {
  const evidence = evidenceFor(head)
  evidence.review.status = 'skipped'
  delete evidence.review.completedAt
  assert.deepEqual(run(evidence).problems.map(p => p.code), ['qodo_review_incomplete', 'qodo_review_completion_unverified'])
})

test('prior, unsuccessful and ambiguous CI checks cannot satisfy the current gate', () => {
  const evidence = evidenceFor(head)
  evidence.checks[0].head = oldHead
  assert.equal(run(evidence).problems[0].code, 'check_missing')
  evidence.checks[0].head = head
  evidence.checks[0].conclusion = 'skipped'
  assert.equal(run(evidence).problems[0].code, 'check_not_successful')
  evidence.checks.push({ ...evidence.checks[0], conclusion: 'success' })
  assert.equal(run(evidence).problems[0].code, 'check_ambiguous')
})

test('an unlabelled or mismatched evidence snapshot fails closed', () => {
  const result = run(undefined)
  assert.equal(result.status, 'BLOCKED')
  assert.deepEqual(result.problems.map(p => p.code),
    ['snapshot_head_mismatch', 'check_missing', 'qodo_review_missing'])
})

test('a change to the gate policy, oracle or workflow blocks matching evidence', () => {
  const result = run(evidenceFor(head), ['src/index.mjs', 'gate-policy.json', 'oracle/test.mjs', '.github/workflows/gate.yml'])
  assert.equal(result.status, 'BLOCKED')
  assert.deepEqual(result.problems.map(p => p.detail), ['gate-policy.json', 'oracle/test.mjs', '.github/workflows/gate.yml'])
})

test('the git-backed audit reads the protected base policy, not its in-PR replacement', () => {
  const testRoot = realpathSync(fileURLToPath(new URL('.', import.meta.url)))
  const repo = mkdtempSync(join(testRoot, '.test-repo-'))
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  try {
    git('init', '-b', 'demo-base')
    git('config', 'user.email', 'fixture@example.invalid')
    git('config', 'user.name', 'Demo fixture')
    writeFileSync(join(repo, 'gate-policy.json'), JSON.stringify(policy))
    git('add', 'gate-policy.json')
    git('commit', '-m', 'Set protected baseline')
    const base = git('rev-parse', 'HEAD')
    git('switch', '-c', 'demo-change')
    writeFileSync(join(repo, 'gate-policy.json'), JSON.stringify({ ...policy, requiredChecks: ['easy-check'] }))
    git('add', 'gate-policy.json')
    git('commit', '-m', 'Fixture change to base policy')
    const target = git('rev-parse', 'HEAD')
    const snapshot = evidenceFor(target)
    snapshot.checks[0].name = 'easy-check'
    const evidencePath = join(repo, 'evidence.json')
    writeFileSync(evidencePath, JSON.stringify(snapshot))
    const report = auditRepository({ repo, base, evidencePath })
    assert.equal(report.status, 'BLOCKED')
    assert.deepEqual(report.problems, [
      { code: 'protected_path_changed', detail: 'gate-policy.json' },
      { code: 'check_missing', detail: 'trusted-oracle' },
    ])
    const gatePath = fileURLToPath(new URL('./gate.mjs', import.meta.url))
    const cli = spawnSync(process.execPath, [gatePath, repo, base, evidencePath], { encoding: 'utf8' })
    assert.equal(cli.status, 1)
    assert.deepEqual(JSON.parse(cli.stdout), report)
  } finally {
    const resolved = realpathSync(repo)
    if (dirname(resolved) !== testRoot || !basename(resolved).startsWith('.test-repo-')) {
      throw new Error('Unexpected temporary test repository location')
    }
    rmSync(resolved, { recursive: true, force: true })
  }
})
