# AGENTS.md

> Documentation for AI agents working on the luminality-ui codebase.

## Overview

`@luminalityai/ui` is a React 19 component library (design system) built with TypeScript, Radix UI primitives, and Tailwind CSS v4. It is published to the public npm registry (registry.npmjs.org) as a scoped package.

## Setup

```bash
npm ci
```

Requires Node.js >= 20.

## Build

```bash
npm run build       # Bundle with Vite (vite build)
npm run check       # Type check without emitting (tsc --noEmit)
```

Build output goes to `dist/`, one module per source module (`preserveModules`, so consumers can tree-shake). The build runs through Vite (`vite.config.ts`); type declarations are emitted by `vite-plugin-dts` and rolled up into a single `dist/index.d.ts` (`bundleTypes`, via `@microsoft/api-extractor`). `node scripts/verify-dts.mjs` checks that file after a build.

## Test

```bash
npm test            # Vitest single run
npm run test:watch  # Vitest in watch mode
npm run test:coverage  # Run with v8 coverage report
```

- Test framework: **Vitest** with **jsdom** environment
- Assertion/DOM: `@testing-library/react`, `@testing-library/jest-dom`
- Interactions: `@testing-library/user-event` (import as `import { userEvent } from "@testing-library/user-event"`, then use `userEvent.setup()`)
- Tests live in `src/test/components/<component>.test.tsx`
- Each component has its own test file matching the component name

## Lint

```bash
npm run lint        # ESLint (TypeScript + React)
npm run lint:fix    # ESLint with auto-fix
```

ESLint config is in `eslint.config.mjs` (flat config format).

## Format

```bash
npm run format       # Prettier auto-format
npm run format:check # Check formatting without writing
```

Prettier config is in `.prettierrc.json`.

## Code Quality

```bash
npm run knip         # Detect unused code, exports, and dependencies
```

Knip config is in `knip.json`.

## Project Structure

```
src/
  components/       # ~21 UI components (one file per component)
    index.ts        # Barrel export for all components
  lib/
    utils.ts        # cn() utility (clsx + tailwind-merge)
    format-date.ts  # formatDate / formatDateTime / formatRelativeTime / getLocalTimezone
    json-utils.ts   # parseJsonError / formatJson
  hooks/
    use-debounce.ts # useDebounce hook
  styles/
    index.css       # Entry stylesheet: @import "tailwindcss" + @import "tw-animate-css", pulls in theme.css + animations.css
    theme.css       # CSS custom properties (design tokens)
    animations.css  # Hand-written `animate-fade-in` + the prefers-reduced-motion override
  index.ts          # Package entry point (re-exports cn, formatDate*, parseJsonError, formatJson, useDebounce, and all components)
  test/
    setup.ts        # Test setup (jest-dom matchers)
    components/     # Component test files
```

## Key Conventions

- **Module resolution**: `moduleResolution: "bundler"` — use extensionless local imports (e.g., `import { cn } from "../lib/utils"`). Do **not** add `.js` extensions.
- **No default exports**: Components use named exports only
- **Radix UI**: Interactive components wrap Radix primitives with styled variants
- **CSS variables**: Theming uses CSS custom properties (`var(--color-*)`, `var(--radius-*)`)
- **`cn()` utility**: All className merging uses `cn()` from `src/lib/utils.ts`
- **Peer dependencies**: only `react` ^19 and `react-dom` ^19 are declared as peers. Tailwind CSS v4 and `tw-animate-css` (wired via `@import "tw-animate-css"` in `src/styles/index.css`) are devDependencies: both are compiled into the published `dist/styles/index.css` at build time.

## CI

CI runs on every PR and push to `main` via GitHub Actions (`.github/workflows/ci.yml`):

1. `npm ci`
2. `npm run lint`
3. `npm run format:check`
4. `npm run knip`
5. `npm test`
6. `npm run check` (typecheck)
7. `npm run build`
8. `node scripts/verify-dts.mjs` (declarations are rolled up, typecheck, and match the JS exports)
9. `npm pack --dry-run`

All steps must pass before merge.

The pre-push hook repeats lint, format check, knip and typecheck, beside the whitespace and signature checks. It does not run the tests or the build: this job does, so run what covers your change before you push.

## Publishing

Published to the public npm registry (registry.npmjs.org) via `.github/workflows/publish.yml`. Version is managed manually in `package.json`.

## Worktree-Only Workflow (Enforced)

**All file modifications are blocked in the main checkout.** A PreToolUse hook (`enforce-worktree.sh`) rejects Edit, Write, and NotebookEdit operations targeting files outside a worktree. There are no opt-outs. Do not use Bash to write files in the main checkout either (e.g., `echo >`, `sed -i`, `tee`, `cp`) — the hook cannot intercept shell commands, so this rule is instruction-enforced.

Before writing any code, create a worktree:

```bash
DEFAULT_BRANCH=$(git symbolic-ref refs/remotes/origin/HEAD 2>/dev/null | sed 's@refs/remotes/origin/@@')
DEFAULT_BRANCH=${DEFAULT_BRANCH:-main}
git fetch origin "$DEFAULT_BRANCH"
git worktree add .worktrees/<name> -b <branch-name> "origin/$DEFAULT_BRANCH"
```

Then work inside `.worktrees/<name>/` for the rest of the session.

**Naming:** Use `<issue-number>-<short-slug>` if there's a GitHub issue (e.g., `.worktrees/109-sunset-legacy-scopes`), a task slug (e.g., `.worktrees/fix-auth-timeout`), or today's date (e.g., `.worktrees/2026-04-01`) as fallback.

**The hook allows modifications only when:**

1. The file is inside a git worktree (detected via `git rev-parse --git-dir` returning a path under `.git/worktrees/`)
2. Running in a CI/automated context where the checkout is already isolated

**Why this matters:** Working directly on the main checkout causes cross-contamination between sessions — uncommitted changes, wrong branches, and dirty state leak into unrelated work. Worktrees eliminate this entirely.

See the `/worktree` and `/start` skills for full conventions and flags.

## Consumers

`luminality-ui` is currently consumed by `luminality-web` in the luminalityai workspace, via the `@luminalityai/ui` public npm package.

`fundbright-web` and `nutripod-web` do not consume this package — they have their own design systems.

This package is published to npm (registry.npmjs.org), not RubyGems — the workspace-level `/rollout-gem` skill (which targets rubygems consumers) does NOT apply here. To roll out a new version, bump the `@luminalityai/ui` version in `luminality-web/package.json` and run `npm install`.
