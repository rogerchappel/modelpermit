#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const expectedFiles = [
  "src/cli.js",
  "src/index.js",
  "fixtures/strict.json",
  "fixtures/dangerous.json",
  "fixtures/conflicting.json",
  "fixtures/invalid.json",
  "fixtures/malformed.json",
  "README.md",
  "LICENSE",
  "SECURITY.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "CODE_OF_CONDUCT.md"
];

const repositoryPath = fileURLToPath(new URL("../", import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), "modelpermit-package-smoke-"));
try {
  const output = execFileSync("npm", ["pack", "--json", "--pack-destination", scratch], {
    cwd: repositoryPath,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"]
  });

  const [pack] = JSON.parse(output);
const packedFiles = new Set(pack.files.map((file) => file.path));
const missing = expectedFiles.filter((file) => !packedFiles.has(file));

if (missing.length > 0) {
  console.error("modelpermit package smoke failed; missing expected file(s):");
  for (const file of missing) {
    console.error(`- ${file}`);
  }
  throw new Error("package smoke failed: missing expected files");
}

const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
if (packageJson.bin?.modelpermit !== "./src/cli.js") {
  console.error("modelpermit package smoke failed; expected modelpermit bin in package metadata.");
  throw new Error("package smoke failed: invalid bin metadata");
}

const tarball = join(scratch, pack.filename);
const consumer = join(scratch, "consumer");
execFileSync("npm", ["install", "--ignore-scripts", "--prefix", consumer, tarball], {
  stdio: "inherit"
});
const cli = join(consumer, "node_modules/.bin/modelpermit");
const help = execFileSync(cli, ["--help"], { encoding: "utf8" });
if (!help.includes("Usage:\n  modelpermit")) {
  throw new Error("installed modelpermit bin did not print its expected usage output");
}

const check = execFileSync(cli, ["check", join(repositoryPath, "fixtures/strict.json")], {
  encoding: "utf8"
});
if (!check.includes("Status: valid")) {
  throw new Error("installed modelpermit bin did not report a passing policy check");
}
execFileSync(
  process.execPath,
  ["--input-type=module", "--eval", 'import("modelpermit").then(({ describeModelPermit }) => { if (!describeModelPermit()) process.exit(1); })'],
  { cwd: consumer, stdio: "inherit" }
);

  console.log(`modelpermit package smoke passed with ${pack.files.length} packed file(s).`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
