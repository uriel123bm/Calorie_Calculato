import test from "node:test";
import assert from "node:assert/strict";
import { nextVersion, replaceVersion } from "./bump-version.mjs";

test("patch, minor and major bumps", () => {
  assert.equal(nextVersion("3.8.13", "patch"), "3.8.14");
  assert.equal(nextVersion("3.8.13", "minor"), "3.9.0");
  assert.equal(nextVersion("3.8.13", "major"), "4.0.0");
});

test("rejects bad versions and kinds", () => {
  assert.throws(() => nextVersion("3.8", "patch"));
  assert.throws(() => nextVersion("3.8.1-beta", "patch"));
  assert.throws(() => nextVersion("3.8.1", "huge"));
});

test("replaceVersion replaces exactly the expected count", () => {
  const lock = '{\n  "version": "1.2.3",\n  "packages": {"": {"version": "1.2.3"}}\n}';
  const out = replaceVersion(lock, "1.2.3", "1.2.4", 2);
  assert.equal(out.split('"version": "1.2.4"').length - 1, 2);
  assert.throws(() => replaceVersion(lock, "1.2.3", "1.2.4", 1));
});
