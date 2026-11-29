import test from "node:test";
import assert from "node:assert/strict";
import { verifyReleaseTag } from "../scripts/verify-release-tag.mjs";

test("accepts a valid tag resolving to HEAD", () => {
  assert.equal(verifyReleaseTag({ refName: "v1.2.3", head: "abc", resolveTag: () => "abc" }), true);
});

test("rejects a tag resolving to a different commit", () => {
  assert.throws(() => verifyReleaseTag({ refName: "v1.2.3", head: "abc", resolveTag: () => "def" }), /does not resolve/);
});

test("rejects invalid tag names", () => {
  assert.throws(() => verifyReleaseTag({ refName: "main", head: "abc", resolveTag: () => "abc" }), /Invalid release tag/);
});
