import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { checkReleaseInstall } from "../scripts/check-release-install.mjs";

const releaseContract = (install = "npm ci") => `on:
  push:
    tags:
      - 'v*.*.*'

permissions:
  contents: write
  id-token: write

steps:
  - run: ${install}
  - id: pack
    run: echo "tarball=$(npm pack --silent)" >> "$GITHUB_OUTPUT"
  - run: npm publish "\${{ steps.pack.outputs.tarball }}" --provenance --access public
  - run: gh release create "$GITHUB_REF_NAME" "\${{ steps.pack.outputs.tarball }}"
`;

function fixture({ lockfile = true, install = "npm ci", release } = {}) {
  const root = mkdtempSync(join(tmpdir(), "modelpermit-release-install-"));
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  if (lockfile) writeFileSync(join(root, "package-lock.json"), "{}\n");

  for (const name of ["ci.yml", "release-dry-run.yml", "release.yml"]) {
    const source = name === "release.yml"
      ? release ?? releaseContract(install)
      : `steps:\n  - name: Install dependencies\n    run: ${install}\n`;
    writeFileSync(
      join(root, ".github/workflows", name),
      name === "ci.yml" ? `${source}  - run: npm run release:check\n` : source,
    );
  }
  return root;
}

describe("release install readiness", () => {
  it("accepts a lockfile with npm ci in every release workflow", () => {
    assert.deepEqual(checkReleaseInstall(fixture()), []);
  });

  it("requires CI to execute the release readiness contract", () => {
    const root = fixture();
    const workflowPath = join(root, ".github/workflows/ci.yml");
    const source = readFileSync(workflowPath, "utf8");
    writeFileSync(workflowPath, `${source}  - run: npm run release:check\n`);
    assert.deepEqual(checkReleaseInstall(root), []);

    writeFileSync(workflowPath, source.replace("npm run release:check", "npm test"));
    assert.deepEqual(checkReleaseInstall(root), [
      ".github/workflows/ci.yml must run npm run release:readiness or npm run release:check",
    ]);
  });

  it("reports a missing lockfile", () => {
    assert.deepEqual(checkReleaseInstall(fixture({ lockfile: false })), [
      "package-lock.json is required for deterministic npm installs",
    ]);
  });

  it("rejects npm install in each workflow with its deterministic-install diagnostic", () => {
    for (const name of ["ci.yml", "release-dry-run.yml", "release.yml"]) {
      const root = fixture();
      const workflowPath = join(root, ".github/workflows", name);
      const source = readFileSync(workflowPath, "utf8");
      writeFileSync(workflowPath, source.replace("npm ci", "npm install"));

      const errors = checkReleaseInstall(root);
      assert.equal(errors.length, 1, `${name}: ${errors.join(", ")}`);
      assert.equal(errors[0], `.github/workflows/${name} must install project dependencies with npm ci`);
    }
  });

  it("reports each required workflow when its npm ci command is missing", () => {
    for (const name of ["ci.yml", "release-dry-run.yml", "release.yml"]) {
      const root = fixture();
      const workflowPath = join(root, ".github/workflows", name);
      const source = name === "release.yml"
        ? releaseContract().replace("  - run: npm ci\n", "")
        : name === "ci.yml"
          ? "steps:\n  - run: echo 'dependencies omitted'\n  - run: npm run release:check\n"
          : "steps:\n  - run: echo 'dependencies omitted'\n";
      writeFileSync(workflowPath, source);

      const errors = checkReleaseInstall(root);
      assert.equal(errors.length, 1, `${name}: ${errors.join(", ")}`);
      assert.ok(errors[0].includes(`${name} must install project dependencies with npm ci`), `${name}: ${errors[0]}`);
    }
  });

  it("requires the tag workflow to publish and attach the exact packed artifact", () => {
    const validRelease = releaseContract();
    assert.deepEqual(checkReleaseInstall(fixture({ release: validRelease })), []);

    const equivalentFormatting = `on:
  push:
    tags:
      - 'v*.*.*'

permissions:
  contents: write
  id-token: write

steps:
  - name: Install dependencies
    run: npm ci
  - name: Pack
    id: pack
    run: |
      echo "tarball=$(npm pack --silent)" >> "$GITHUB_OUTPUT"
  - name: Publish
    run: npm publish "\${{ steps.pack.outputs.tarball }}" --provenance --access public
  - name: Attach artifact
    run: gh release create "$GITHUB_REF_NAME" "\${{ steps.pack.outputs.tarball }}"
`;
    assert.deepEqual(checkReleaseInstall(fixture({ release: equivalentFormatting })), []);

    for (const [missing, source] of [
      ["pack output", validRelease.replace('  - id: pack\n    run: echo "tarball=$(npm pack --silent)" >> "$GITHUB_OUTPUT"\n', "")],
      ["publish the pack output with provenance", validRelease.replace('  - run: npm publish "${{ steps.pack.outputs.tarball }}" --provenance --access public\n', "")],
      ["pack output", validRelease.replace('  - id: pack\n    run: echo "tarball=$(npm pack --silent)" >> "$GITHUB_OUTPUT"\n', '  - id: pack\n    run: echo "tarball=other.tgz" >> "$GITHUB_OUTPUT"\n')],
      ["release attachment", validRelease.replace('gh release create "$GITHUB_REF_NAME" "${{ steps.pack.outputs.tarball }}"', 'gh release create "$GITHUB_REF_NAME" "other.tgz"')],
    ]) {
      const errors = checkReleaseInstall(fixture({ release: source }));
      assert.ok(errors.some((error) => error.includes(missing)), `${missing}: ${errors.join(", ")}`);
    }
  });
});
