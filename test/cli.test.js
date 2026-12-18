import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { promisify } from "node:util";

import { VERSION, checkPermit, describeModelPermit } from "../src/index.js";

const execFileAsync = promisify(execFile);

describe("modelpermit CLI", () => {
  it("describes the current release scope", () => {
    assert.equal(VERSION, "0.1.0");
    assert.match(describeModelPermit(), /validates local model-use policy drafts/);
  });

  it("prints help text from the executable entrypoint without reading project files", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const directory = await mkdtemp(join(tmpdir(), "modelpermit-help-"));

    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [
        new URL("../src/cli.js", import.meta.url).pathname,
        "--help",
      ], { cwd: directory });

      assert.equal(stderr, "");
      assert.match(stdout, /modelpermit 0\.1\.0/);
      assert.match(stdout, /validates local model-use policy drafts/);
      assert.match(stdout, /Usage:/);
      assert.match(stdout, /modelpermit check <file> \[--json\] \[--output <file>\]/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("returns a non-zero code for unknown arguments", async () => {
    await assert.rejects(
      execFileAsync(process.execPath, ["src/cli.js", "--unknown"]),
      (error) => {
        assert.equal(error.code, 2);
        assert.match(error.stderr, /unknown argument --unknown/);
        return true;
      },
    );
  });

  it("rejects non-plain policy objects while accepting JSON-shaped objects", () => {
    for (const policy of [new Date(), Object.create({ allowedModels: ["gpt-5-mini"] })]) {
      const result = checkPermit(policy);
      assert.equal(result.valid, false);
      assert.deepEqual(result.errors, ["policy must be a JSON object"]);
    }

    assert.equal(checkPermit(Object.assign(Object.create(null), { allowedModels: ["gpt-5-mini"] })).valid, true);
  });

  it("validates strict policy objects without warnings", () => {
    const result = checkPermit({
      allowedModels: ["gpt-5-mini"],
      deniedModels: ["legacy-unsafe-model"],
      approvalMode: "manual",
      network: "none",
      writePaths: ["./reports"]
    });

    assert.equal(result.valid, true);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
  });

  it("rejects a model present in both allow and deny lists", () => {
    const result = checkPermit({
      allowedModels: ["gpt-5-mini"],
      deniedModels: ["gpt-5-mini"]
    });

    assert.equal(result.valid, false);
    assert.deepEqual(result.errors, [
      "allowedModels and deniedModels overlap: gpt-5-mini"
    ]);
  });

  it("rejects unknown policy fields in deterministic order", () => {
    const result = checkPermit({
      writePath: ["./reports"],
      allowedModels: ["gpt-5-mini"],
      netwrok: "none"
    });

    assert.equal(result.valid, false);
    assert.deepEqual(result.errors, [
      "unsupported policy fields: netwrok, writePath"
    ]);
    assert.deepEqual(result.warnings, []);
  });

  it("rejects overlapping model ids despite surrounding whitespace", () => {
    const result = checkPermit({ allowedModels: [" x"], deniedModels: ["x "] });
    assert.equal(result.valid, false);
    assert.deepEqual(result.errors, ["allowedModels and deniedModels overlap: x"]);
  });

  it("reports multiple overlaps once in deterministic order", () => {
    const result = checkPermit({
      allowedModels: ["model-z", "model-a", "model-z"],
      deniedModels: ["model-z", "model-a", "model-a"]
    });

    assert.equal(result.valid, false);
    assert.deepEqual(result.errors, [
      "allowedModels and deniedModels overlap: model-a, model-z"
    ]);
  });

  it("warns on permissive network and root write scopes", () => {
    const result = checkPermit({
      allowedModels: ["gpt-5"],
      approvalMode: "auto",
      network: "any",
      writePaths: ["/"]
    });

    assert.equal(result.valid, true);
    assert.match(result.warnings.join("\n"), /network:any/);
    assert.match(result.warnings.join("\n"), /root access/);
  });

  it("writes reports to an explicit destination and keeps stdout empty", async () => {
    const { mkdtemp, readFile, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const directory = await mkdtemp(join(tmpdir(), "modelpermit-report-"));
    const destination = join(directory, "report.json");
    try {
      const { stdout } = await execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/strict.json", "--json", "--output", destination]);
      assert.equal(stdout, "");
      const report = JSON.parse(await readFile(destination, "utf8"));
      assert.equal(report.valid, true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects duplicate --json options", async () => {
    await assert.rejects(
      execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/strict.json", "--json", "--json"]),
      (error) => {
        assert.equal(error.code, 2);
        assert.match(error.stderr, /--json may only be specified once/);
        return true;
      },
    );
  });

  it("reports malformed JSON with a useful diagnostic", async () => {
    const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const directory = await mkdtemp(join(tmpdir(), "modelpermit-malformed-json-"));
    const policyFile = join(directory, "policy.json");
    try {
      await writeFile(policyFile, "{ invalid json", "utf8");
      await assert.rejects(
        execFileAsync(process.execPath, ["src/cli.js", "check", policyFile]),
        (error) => {
          assert.equal(error.code, 1);
          assert.match(error.stderr, /modelpermit: .*JSON|modelpermit: .*position/i);
          return true;
        },
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects repeated --output options without creating an output file", async () => {
    const { mkdtemp, access, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const directory = await mkdtemp(join(tmpdir(), "modelpermit-duplicate-output-"));
    const destination = join(directory, "report.json");
    try {
      await assert.rejects(
        execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/strict.json", "--output", destination, "--output", destination]),
        (error) => {
          assert.equal(error.code, 2);
          assert.match(error.stderr, /--output may only be specified once/);
          return true;
        },
      );
      await assert.rejects(access(destination), { code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("requires a destination for --output", async () => {
    await assert.rejects(
      execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/strict.json", "--output"]),
      (error) => error.code === 2 && /--output requires a file path/.test(error.stderr),
    );
  });

  it("rejects output paths that resolve to the input policy", async () => {
    for (const destination of ["fixtures/strict.json", "./fixtures/../fixtures/strict.json"]) {
      const original = await readFile("fixtures/strict.json", "utf8");
      await assert.rejects(
        execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/strict.json", "--output", destination]),
        (error) => error.code === 2 && /destination must differ/.test(error.stderr),
      );
      assert.equal(await readFile("fixtures/strict.json", "utf8"), original);
    }
  });

  it("prints JSON for valid policy fixtures through the CLI", async () => {
    const { stdout } = await execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/strict.json", "--json"]);
    const report = JSON.parse(stdout);

    assert.equal(report.valid, true);
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.warnings, []);
  });

  it("rejects empty denied model and write path entries", () => {
    const result = checkPermit({
      allowedModels: ["gpt-5-mini"],
      deniedModels: ["", "legacy-unsafe-model"],
      writePaths: ["./reports", " "]
    });

    assert.equal(result.valid, false);
    assert.match(result.errors.join("\n"), /deniedModels entries/);
    assert.match(result.errors.join("\n"), /writePaths entries/);
  });

  it("rejects non-array write path scopes", () => {
    const result = checkPermit({
      allowedModels: ["gpt-5-mini"],
      writePaths: "./reports"
    });

    assert.equal(result.valid, false);
    assert.match(result.errors.join("\n"), /writePaths must be an array/);
  });

  it("rejects every supplied approval mode outside the documented values", () => {
    for (const approvalMode of ["", false, null, "sometimes"]) {
      const result = checkPermit({ allowedModels: ["gpt-5-mini"], approvalMode });

      assert.equal(result.valid, false);
      assert.match(result.errors.join("\n"), /approvalMode must be one of manual, ask, auto/);
    }
  });

  it("rejects every supplied network policy outside the documented values", () => {
    for (const network of ["", false, null, "restricted"]) {
      const result = checkPermit({ allowedModels: ["gpt-5-mini"], network });

      assert.equal(result.valid, false);
      assert.match(result.errors.join("\n"), /network must be one of none, allowlist, any/);
    }
  });

  it("rejects falsy non-array write path scopes", () => {
    for (const writePaths of ["", false, null]) {
      const result = checkPermit({ allowedModels: ["gpt-5-mini"], writePaths });

      assert.equal(result.valid, false);
      assert.match(result.errors.join("\n"), /writePaths must be an array when present/);
    }
  });

  it("returns field-specific errors for non-array model lists", () => {
    const cases = [
      ["allowedModels", "gpt-5-mini", /allowedModels must be a non-empty array/],
      ["allowedModels", { model: "gpt-5-mini" }, /allowedModels must be a non-empty array/],
      ["allowedModels", 42, /allowedModels must be a non-empty array/],
      ["deniedModels", "legacy-unsafe-model", /deniedModels must be an array when present/],
      ["deniedModels", { model: "legacy-unsafe-model" }, /deniedModels must be an array when present/],
      ["deniedModels", false, /deniedModels must be an array when present/],
    ];

    for (const [field, value, message] of cases) {
      const result = checkPermit({ allowedModels: ["gpt-5-mini"], [field]: value });

      assert.equal(result.valid, false);
      assert.match(result.errors.join("\n"), message);
      assert.deepEqual(result.warnings, []);
    }
  });

  it("rejects arguments outside the documented check grammar", async () => {
    const cases = [
      [["check", "fixtures/strict.json", "--bogus"], /unsupported option --bogus/],
      [["check", "--bogus", "fixtures/strict.json"], /unsupported option --bogus/],
      [["check", "fixtures/strict.json", "extra.json"], /unexpected argument extra\.json/],
      [["check", "fixtures/strict.json", "--json", "--json"], /--json may only be specified once/],
      [["check", "fixtures/strict.json", "--output", "report.json", "extra.json"], /unexpected argument extra\.json/],
      [["check", "--json", "fixtures/strict.json"], /policy JSON file must come before --json/],
    ];

    for (const [args, message] of cases) {
      await assert.rejects(execFileAsync(process.execPath, ["src/cli.js", ...args]), (error) => {
        assert.equal(error.code, 2);
        assert.match(error.stderr, message);
        assert.match(error.stderr, /Usage:\n  modelpermit check <file> \[--json\]/);
        return true;
      });
    }
  });

  it("fails invalid policy fixtures through the CLI", async () => {
    await assert.rejects(
      execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/invalid.json", "--json"]),
      (error) => {
        const report = JSON.parse(error.stdout);
        assert.equal(error.code, 1);
        assert.equal(report.valid, false);
        assert.ok(report.errors.length >= 2);
        return true;
      },
    );
  });

  it("rejects typoed policy fields through the CLI", async () => {
    await assert.rejects(
      execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/unknown-field.json", "--json"]),
      (error) => {
        const report = JSON.parse(error.stdout);
        assert.equal(error.code, 1);
        assert.deepEqual(report.errors, ["unsupported policy field: netwrok"]);
        return true;
      },
    );
  });

  it("reports conflicting model ids from a fixture through the CLI", async () => {
    await assert.rejects(
      execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/conflicting.json", "--json"]),
      (error) => {
        const report = JSON.parse(error.stdout);
        assert.equal(error.code, 1);
        assert.equal(report.valid, false);
        assert.deepEqual(report.errors, [
          "allowedModels and deniedModels overlap: model-a, model-z"
        ]);
        return true;
      },
    );
  });

  it("reports all invalid supplied optional fields through the CLI", async () => {
    await assert.rejects(
      execFileAsync(process.execPath, ["src/cli.js", "check", "fixtures/invalid-optional-fields.json", "--json"]),
      (error) => {
        const report = JSON.parse(error.stdout);
        assert.equal(error.code, 1);
        assert.equal(report.valid, false);
        assert.equal(report.errors.length, 3);
        assert.match(report.errors.join("\n"), /approvalMode/);
        assert.match(report.errors.join("\n"), /network/);
        assert.match(report.errors.join("\n"), /writePaths/);
        return true;
      },
    );
  });
});
