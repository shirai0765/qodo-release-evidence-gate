# Release Evidence Gate

A prototype that checks whether CI and Qodo review evidence describes the current PR commit. It reads the policy from a protected base revision. A change to a protected path, a skipped check or review, or a review of an earlier commit blocks the result.

## Reproduce

Use Node.js 20+ and Git. There are no package dependencies.

```sh
node --test gate.test.mjs
node demo.mjs
node gate.mjs <local-repository> <full-commit-id-of-protected-base> <evidence.json>
```

The demo compares synthetic passing checks and reviews from two different commits. The older evidence blocks the decision. Evidence for the proposed commit passes the consistency check and remains pending source verification. The demo can run in a fresh clone without configuring a policy file or an external service.

The protected base must contain `gate-policy.json` with `requiredChecks` and `protectedPaths` string arrays. A path ending in `/` protects that directory. Include the policy, the trusted test files, and the workflow in the protected paths. Run the checker from a trusted revision or a separate trusted location. The tool assumes the operator obtains the protected base SHA independently of the PR.

The evidence file has a top-level `head`, a `checks` array of `name`, `head`, `status`, and `conclusion`, and a `review` object with `provider`, `head`, `status`, and ISO `completedAt`. The gate compares structured commit identifiers. It does not search comments for a SHA string. An absent or skipped review remains blocked.

Exit 0 means the supplied JSON is internally consistent and awaits source verification. Exit 1 means an evidence or policy check blocked the PR. Exit 2 means the audit could not run. The gate never authorizes a merge.

## Contest evidence

The tests in this prototype use synthetic CI and review records. The recorded test result does not represent a hosted CI run or an actual Qodo review. Before use in a live repo, obtain the real check and review metadata through an authenticated source, run the protected oracle independently of the proposed changes, and enforce the check with branch protection. Record who verified the source and who approved the merge.
