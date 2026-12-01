import { auditSnapshot } from './gate.mjs'

const proposedCommit = 'a'.repeat(40)
const olderCommit = 'b'.repeat(40)
const policy = { requiredChecks: ['tests'], protectedPaths: ['gate-policy.json'] }

function inspectEvidence(evidenceCommit) {
  return auditSnapshot({
    head: proposedCommit,
    policy,
    changedPaths: ['src/example.mjs'],
    evidence: {
      head: proposedCommit,
      checks: [{ name: 'tests', head: evidenceCommit, status: 'completed', conclusion: 'success' }],
      review: {
        provider: 'qodo',
        head: evidenceCommit,
        status: 'completed',
        completedAt: '2026-12-01T12:00:00Z',
      },
    },
  })
}

console.log(JSON.stringify({
  source: 'synthetic demo evidence',
  earlierCommitEvidence: inspectEvidence(olderCommit),
  proposedCommitEvidence: inspectEvidence(proposedCommit),
}, null, 2))
