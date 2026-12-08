import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('validator invokes modelpermit test, build, and smoke scripts', async (t) => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'modelpermit-validator-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const fixtureRoot = path.join(tempRoot, 'repo');
  const binRoot = path.join(tempRoot, 'bin');
  await (await import('node:fs/promises')).mkdir(path.join(fixtureRoot, '.github'), { recursive: true });
  await (await import('node:fs/promises')).mkdir(path.join(fixtureRoot, 'docs'), { recursive: true });
  await (await import('node:fs/promises')).mkdir(path.join(fixtureRoot, 'scripts'), { recursive: true });
  await (await import('node:fs/promises')).mkdir(binRoot);

  for (const file of ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md', '.github/pull_request_template.md', 'scripts/validate.sh']) {
    const target = path.join(fixtureRoot, file);
    await (await import('node:fs/promises')).mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, 'fixture\n');
  }
  await writeFile(path.join(fixtureRoot, 'package.json'), JSON.stringify({
    scripts: Object.fromEntries(['test', 'build', 'smoke', 'package:smoke', 'release:check'].map((name) => [name, `printf '%s\\n' ${name} >> "$VALIDATOR_LOG"`])),
  }));

  const npmStub = path.join(binRoot, 'npm');
  await writeFile(npmStub, '#!/bin/sh\n[ "$1" = run ] || exit 2\nprintf "%s\\n" "$2" >> "$VALIDATOR_LOG"\n');
  await (await import('node:fs/promises')).chmod(npmStub, 0o755);
  const logPath = path.join(tempRoot, 'ran.log');
  const result = spawnSync('bash', [path.join(repositoryRoot, 'scripts/validate.sh')], {
    cwd: fixtureRoot,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${binRoot}:${process.env.PATH}`, VALIDATOR_LOG: logPath },
  });

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual((await readFile(logPath, 'utf8')).trim().split('\n'), ['test', 'build', 'smoke', 'package:smoke', 'release:check']);
});
