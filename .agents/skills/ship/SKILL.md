---
name: ship
description: "Finalize changes in luminality-ui (npm design-system package), create a signed commit, open a PR, then continues into /babysit to drive the PR to ready. Runs typecheck, lint, format, knip, tests, build, and a dts emission guard before pushing; after opening the PR it continues into /babysit to drive the PR to ready. Invoke when the user says 'ship', 'create a PR', 'open a pull request', 'push changes', 'finalize', or '/ship'."
model: sonnet
---

# Ship Skill (luminality-ui)

Finalize changes in the `@luminalityai/ui` design-system package, create a signed commit, and open a GitHub PR.

`luminality-ui` is an npm package published to npm (registry.npmjs.org) via a tag-driven release workflow — it builds with Vite library mode and emits a single rolled-up `dist/index.d.ts` via `vite-plugin-dts` (`bundleTypes`, powered by `@microsoft/api-extractor`). The dts plugin has historically shipped a near-empty `export {}` when something silently broke, so this skill explicitly guards against that on every PR.

## Scope

This skill creates and updates PRs, then continues into the `/babysit` phase, which drives them to ready and merges autonomously once the merge-on-green gate holds (see "Hand off to babysit" below). It does **NOT**:

- Run `gh pr merge` from `/ship` itself. After opening the PR it continues into `/babysit`, which drives it to ready — addressing review findings, fixing CI, rebasing — and **merges it autonomously once the merge-on-green gate holds** (required checks green, mergeable, any required review satisfied). `/babysit` hands off only if a safeguard is missing.
- Cut a release / bump the package version / push a tag — that flow is documented in `RELEASING.md` (release branch -> release PR -> tag push -> `release.yml` -> `publish.yml`). `/ship` is for the regular PR loop only. If the user asks to "ship a release" or "publish a new version", point them at `RELEASING.md` and stop.
- Bypass commit signing, lefthook validation, or the worktree-only hook under any circumstance.

## Branch Naming

Use the GitHub issue number when present:

```
<issue-number>-<short-slug>   # e.g. 92-button-focus-ring
```

Otherwise use a task slug (`fix-tooltip-arrow`) or today's date (`2026-05-27`). Match whatever the worktree name is so the two stay in sync.

Issues live in **`luminalityai/delivery-ops`** (issues are disabled on `luminality-ui`), so PR↔issue linking is cross-repo — see step 6.

## Workflow

### 0. Pre-flight (fail fast)

Run these **before any commit or push work**. Each models a real failure mode from prior sessions; bailing here is cheaper than failing after pushing.

```bash
# (a) We must be inside a worktree, not the main checkout. The worktree hook
# blocks Edit/Write but not Bash, so verify defensively.
GITDIR=$(git rev-parse --git-dir)
case "$GITDIR" in
  *.git/worktrees/*) ;;
  *) echo "ABORT: not in a worktree — workspace rule requires .worktrees/<name>"; exit 1 ;;
esac

# (b) Commit signing key is configured. If unset, surface and STOP — do not
# bypass with --no-gpg-sign, -c commit.gpgsign=false, or SKIP_SIGNED_COMMITS_HOOK=1.
# (Workspace AGENTS.md, "Worktrees only".)
SIGNKEY=$(git config --get user.signingkey)
[ -z "$SIGNKEY" ] && echo "ABORT: user.signingkey unset — signing will fail" && exit 1

# (c) Do NOT probe the SSH agent with `ssh-add -l`. Git's signing path may
# use the 1Password agent socket (via IdentityAgent in ~/.ssh/config),
# op-ssh-sign set as gpg.ssh.program, a custom socket, or the default
# $SSH_AUTH_SOCK. `ssh-add -l` checks only the last one and produces false-
# positive aborts in the others. Trust git: if signing fails at commit
# time, the enforce-signed-commits hook will surface a clear error and
# halt — never bypass it.

# (d) Tree is clean of unintended noise (untracked build output, etc).
git status --porcelain

# (e) Rebased on origin/main so the PR diff is clean.
git fetch origin main
BEHIND=$(git rev-list --count HEAD..origin/main)
[ "$BEHIND" -gt 0 ] && echo "WARN: branch is $BEHIND commits behind origin/main — rebase before push"

# (f) node_modules present in this worktree. Worktrees do NOT share node_modules
# with the main checkout; lefthook will use the wrong tree otherwise.
[ -d node_modules ] || echo "WARN: node_modules missing — run 'npm ci' before push"
```

If any **ABORT** fired, stop and surface to the user. Never work around signing failures or unlock 1Password on the user's behalf — wait for them.

### 1. Gather Context

```bash
git branch --show-current
BASE=$(git merge-base HEAD origin/main)
git log $BASE..HEAD --oneline
git diff $BASE..HEAD --stat
gh pr view --json url,state 2>/dev/null || echo "No PR exists"
```

Extract the issue number from the branch name (e.g. `92-...` -> `92`). If no number, ask the user once or proceed without linking.

**If a PR already exists and is OPEN**, skip PR creation; update the existing PR body if relevant and return its URL.

### 2. Fetch Issue Details (optional)

If `gh` is available and a number was extracted:

```bash
gh issue view <num> --repo luminalityai/delivery-ops --json title,body,labels,assignees,url
```

If unavailable, warn and continue without linking.

### 3. Validate Before Commit

Run the checks below (pre-push enforces all but the tests and the build, which CI's required `Build` job enforces), **in this order**, so problems surface before the squashed commit lands. **Never skip validation.** If a check cannot run (tool missing, network issue), stop and ask the user — never push unvalidated code.

Skip section 3 entirely **only** if the diff is exclusively `*.md` / docs (no `src/`, no `package.json`, no config).

#### 3a. Format and lint — auto-fix first, then verify

```bash
npm run format
npm run format:check

npm run lint:fix
npm run lint
```

#### 3b. Typecheck

```bash
npm run check     # tsc --noEmit, strict mode
```

#### 3c. Knip (unused exports / files / dependencies)

```bash
npm run knip
```

If knip complains about a newly-orphaned export or a dev dep that's no longer referenced, fix it now — lefthook will block the push otherwise.

#### 3d. Unit + axe tests

```bash
npm test
```

If a test fails:

- Related to your change -> fix the code or the test
- Pre-existing and unrelated -> note in PR description and proceed

#### 3e. Build + dts emission guard

This is the load-bearing check that distinguishes this skill from a generic JS-package `/ship`. `vite-plugin-dts` (with `bundleTypes: true`, which rolls every declaration into one `dist/index.d.ts` via `@microsoft/api-extractor`) can "succeed" while emitting useless types: an empty `export {}` stub, or — as 0.9.0/0.10.0 did when the option was still spelled `rollupTypes` and silently ignored — a barrel of `export *` lines instead of the rolled-up file. The build still passes, and consumers (luminality-web) lose types. We catch that here.

```bash
npm run build

# (1) Required artifacts exist
test -f dist/index.js     || { echo "ABORT: dist/index.js not emitted"; exit 1; }
test -f dist/styles/index.css || echo "WARN: dist/styles/index.css missing — CSS export may break"

# (2) Declarations are real: dist/index.d.ts exists, is ONE self-contained file
# (no relative imports, no triple-slash references), typechecks on its own with
# skipLibCheck: false, and declares exactly the names dist/index.js exports.
node scripts/verify-dts.mjs || { echo "ABORT: declaration build is broken (see above)"; exit 1; }
```

The same script runs in CI (`ci.yml`) and before publishing (`publish.yml`).

If the dts guard fires an **ABORT**, do not push. Read the `verify-dts: FAIL:` lines, investigate the `vite-plugin-dts` / api-extractor output, fix the underlying re-export / type-resolution issue, and rebuild. Do not weaken `scripts/verify-dts.mjs` to "make it green" — it exists because broken declaration builds have shipped before (sidekick-ui#122, luminalityai/delivery-ops#441).

#### 3f. Whitespace check

`lefthook.yml`'s pre-push runs `.lefthook/whitespace-check.sh` (and `.lefthook/verify-signatures.sh`). Run the whitespace check here too, so trailing-whitespace / missing-newline issues surface before the commit rather than at the push:

```bash
.lefthook/whitespace-check.sh
```

#### 3g. Validation Complete

Any auto-fix output is still in the working tree and will be picked up when staged.

### 4. Create a Single Signed Commit

```bash
git add -A
BASE=$(git merge-base HEAD origin/main)
git log $BASE..HEAD --oneline
```

Unless `--no-squash` was passed (see Flags Reference), **squash multiple commits on the branch into one**:

```bash
git reset --soft "$BASE"
```

With `--no-squash`, skip the reset and keep the existing commits as-is.

Then commit. The `enforce-signed-commits` PreToolUse hook auto-injects `-S`; pass it explicitly anyway for clarity.

```bash
git commit -S -m "$(cat <<'EOF'
<type>(<scope>): <imperative summary, lowercase, no period>

<Optional body. Explain WHY, not WHAT — the diff shows what.>

Co-Authored-By: Claude <MODEL> <noreply@anthropic.com>
EOF
)"
```

Replace `<MODEL>` with the model actually running this skill (e.g. `Sonnet 4.6`, `Opus 4.7`) — do not hard-code a version, since the harness chooses the model at run time.

Conventional Commits is the established style for this repo (recent merged PRs are all `chore(ci): ...`, `chore(deps): ...`, etc.). Use `feat`, `fix`, `chore`, `refactor`, `docs`, `test`, `build`, `ci`, `perf`, `style` as appropriate. Keep the subject under ~70 chars.

**If signing fails**, surface the exact error from git and stop. Do not retry with `--no-gpg-sign`, `-c commit.gpgsign=false`, `--no-verify`, or `SKIP_SIGNED_COMMITS_HOOK=1`. 1Password agent transients can be retried **once** unchanged; persistent failures wait for the user.

### 5. Push

```bash
git push -u origin HEAD
```

Push with the hooks on. Lefthook's pre-push runs the lint, format, knip, typecheck, whitespace and signature checks again; tests and the build are left to CI. **Never** set `LEFTHOOK=0` or any other bypass (`--no-verify`, `SKIP_SIGNED_COMMITS_HOOK`, etc) when shipping: the workspace rules allow `LEFTHOOK=0` only for routine git such as pulls and branch deletes.

If a force-push is genuinely needed (rebase landed during the session), use `--force-with-lease`, never `--force`.

### 6. Open the PR

Add `--draft` to the `gh pr create` call if the `--draft` flag was passed (see Flags Reference).

```bash
gh pr create --title "<type>(<scope>): <summary matching commit>" --body "$(cat <<'EOF'
## Summary

<1-3 sentences explaining the change and why.>

- <Key change>
- <Key change>

## Related issue

Closes luminalityai/delivery-ops#NN

## Test Plan

- [ ] `npm run check` clean
- [ ] `npm test` passes
- [ ] `npm run build` + `node scripts/verify-dts.mjs` pass (rolled-up `dist/index.d.ts` declares every public export)
- [ ] Storybook renders new/changed components (if applicable)
- [ ] Verified in `luminality-web` against a local `npm link` (if visual regression risk)
EOF
)"
```

Use `Closes` only when this PR finishes the issue: the full `luminalityai/delivery-ops#NN` form closes it on merge, even across repos. If the PR does part of the work, write `Advances luminalityai/delivery-ops#NN` instead and leave a comment on the issue saying what shipped and what remains. A bare `#NN` points at this repo. Drop the line if no issue number is available.

**Do not** add `--reviewer` flags or assign anyone unless the user asks — review routing is owned by humans.

#### Release-PR special case

If this PR is a release prep (version bump + CHANGELOG move), follow `RELEASING.md` instead of this skill — title is `chore: release vX.Y.Z`, no issue link, body is the release notes. `/ship` will still work for the PR mechanics, but **do not** push a tag or trigger `release.yml` from this skill. Tagging is a deliberate human step.

## Hand off to babysit (always-on)

Opening the PR is not the end of `/ship`. Unless the PR is a draft, **continue
into the babysit loop now** — don't stop at "PR created."

Read `~/Workspace/luminalityai/.claude/skills/babysit/SKILL.md` and follow its
loop **inline**: read PR state → address review findings → fix failing CI →
rebase if behind → re-validate (re-running this skill's own validation steps) →
amend the single commit and `--force-with-lease` → iterate to the ready gate.
`/babysit` owns what happens at the gate (merge once the merge-on-green gate holds, or
hand off if a safeguard is missing); the staging deploy-watch + health probe is
`/land`. Do **not** re-invoke `/ship` or `/babysit` via the Skill tool — read
the file and apply it inline.

**If `--draft` was passed, skip babysit** — report the PR URL and stop. A draft
signals the work isn't ready for the merge path yet.

## Output

After completing the workflow, report:

1. Commit hash and one-line subject
2. PR URL
3. Whether the dts guard fired any warnings
4. The linked `delivery-ops` issue: after merge, check that `Closes` closed it, or say what remains if the PR only advances it
5. **Babysit outcome**, one of:
   - **Merged** — the ready gate held (required checks green, approved or no
     review required, `mergeable == MERGEABLE`, not a draft), so the `/babysit`
     phase merged it autonomously. Report the merge.
   - **Blocked / awaiting user** — a stop condition tripped or the PR is
     awaiting review/CI; summarize what's outstanding and what the user needs to
     decide or do next.
   - **Draft** — babysit skipped; PR opened as draft, URL reported.

## Error Handling

| Error                                   | Action                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| Not in a worktree                       | Abort. Ask user to `/worktree` first.                                                  |
| `user.signingkey` unset / signing fails | Surface error, stop. Never bypass.                                                     |
| `node_modules` missing                  | Run `npm ci` (allowed) before retrying validation.                                     |
| Branch behind `origin/main`             | Rebase (`git rebase origin/main`), re-run pre-flight.                                  |
| Knip flags new dead code                | Fix it in the same commit.                                                             |
| dts guard ABORT                         | Investigate `vite-plugin-dts` output, fix re-exports, rebuild. Never weaken the check. |
| A pre-push hook fails                   | Fix the cause and push again. Never skip the hook.                                     |
| PR already exists (OPEN)                | Update its body if needed, return URL.                                                 |
| `gh pr create` fails                    | Run `gh pr view` to check if a PR exists; otherwise surface error.                     |

## Flags Reference

| Flag          | Description                                                             |
| ------------- | ----------------------------------------------------------------------- |
| `--no-squash` | Skip squashing, push existing commits as-is                             |
| `--draft`     | Create PR as draft                                                      |
| `--no-link`   | Skip issue-number extraction (use when branch name has no issue number) |
