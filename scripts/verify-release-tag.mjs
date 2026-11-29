import { execFileSync } from "node:child_process";

export function verifyReleaseTag({ refName, head, resolveTag }) {
  if (!/^v\d+\.\d+\.\d+$/.test(refName)) {
    throw new Error(`Invalid release tag: ${refName}`);
  }
  const tagCommit = resolveTag(refName);
  if (!tagCommit || tagCommit !== head) {
    throw new Error(`Release tag ${refName} does not resolve to checked-out commit ${head}`);
  }
  return true;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  try {
    verifyReleaseTag({
      refName: process.env.GITHUB_REF_NAME ?? "",
      head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      resolveTag: (tag) => execFileSync("git", ["rev-parse", `${tag}^{commit}`], { encoding: "utf8" }).trim(),
    });
    console.log("Release tag matches checked-out commit.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
