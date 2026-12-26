// @vitest-environment node
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, it, expect } from "vitest"

// Issues are disabled on this repository and the org tracker is private, so the
// published package must not advertise a bug tracker. Leaving `bugs` out of
// package.json is not enough: npm publish fills it in from `repository`.
//
// This runs the two calls npm publish uses to build the manifest, taken from the
// npm that is running the tests. Nothing is packed or published.

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..")

interface PackageJson {
  fix(
    path: string,
  ): Promise<{ prepare(): Promise<{ content: { bugs?: unknown } }> }>
}

function npmPackageJson(): PackageJson {
  // npm sets npm_execpath to its own bin/npm-cli.js for `npm test` and `npx`.
  const cli = process.env.npm_execpath
  if (!cli)
    throw new Error(
      "Run this through npm (`npm test`), which sets npm_execpath",
    )
  // Loaded by path: it is part of npm, not a dependency of this package.
  const bundled = join(dirname(cli), "../node_modules/@npmcli/package-json")
  return createRequire(import.meta.url)(bundled) as PackageJson
}

describe("published package manifest", () => {
  it("has no bug tracker link", async () => {
    const prepared = await (await npmPackageJson().fix(root)).prepare()
    expect(prepared.content.bugs).toBeUndefined()
  })
})
