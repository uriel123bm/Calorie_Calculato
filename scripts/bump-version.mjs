// Bump the app version in frontend/package.json and frontend/package-lock.json.
//   node scripts/bump-version.mjs patch|minor|major   (prints the new version)
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export function nextVersion(current, kind) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!m) throw new Error(`Not a plain x.y.z version: ${current}`);
  let [major, minor, patch] = m.slice(1).map(Number);
  if (kind === "major") [major, minor, patch] = [major + 1, 0, 0];
  else if (kind === "minor") [minor, patch] = [minor + 1, 0];
  else if (kind === "patch") patch += 1;
  else throw new Error(`Unknown bump kind: ${kind}`);
  return `${major}.${minor}.${patch}`;
}

// The lockfile carries the version exactly twice (top level and packages[""]).
export function replaceVersion(text, from, to, expected) {
  const needle = `"version": "${from}"`;
  const count = text.split(needle).length - 1;
  if (count !== expected) throw new Error(`Expected ${expected} occurrences of ${needle}, found ${count}`);
  return text.split(needle).join(`"version": "${to}"`);
}

function main() {
  const kind = process.argv[2] || "patch";
  const pkgPath = "frontend/package.json";
  const lockPath = "frontend/package-lock.json";
  const pkgText = fs.readFileSync(pkgPath, "utf8");
  const current = JSON.parse(pkgText).version;
  const next = nextVersion(current, kind);
  fs.writeFileSync(pkgPath, replaceVersion(pkgText, current, next, 1));
  fs.writeFileSync(lockPath, replaceVersion(fs.readFileSync(lockPath, "utf8"), current, next, 2));
  console.log(next);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
