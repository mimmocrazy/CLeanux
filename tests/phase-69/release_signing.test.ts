/**
 * Phase 69 — the RPM is signed on a machine of its own, and what is published is what was tested.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(join(import.meta.dirname, "../..", path), "utf8");
const release = read(".github/workflows/release.yml");
const publish = read(".github/workflows/publish-apt.yml");

const jobs = new Map(
  release
    .slice(release.indexOf("\njobs:\n") + 7)
    .split(/^(?= {2}\w+:$)/m)
    .map((text) => [text.match(/^ {2}(\w+):/)?.[1], text] as const),
);
const job = (name: string) => jobs.get(name) ?? "";

describe("release.yml", () => {
  it("gives the signing key to one job, which builds nothing", () => {
    expect([...jobs.keys()]).toEqual(["build", "sign", "verify", "draft"]);
    for (const [name, text] of jobs)
      expect(text.includes("secrets."), name).toBe(name === "sign");
    expect(job("sign")).not.toMatch(
      /\b(npm|npx|node|cargo|make|rust-toolchain|docker)\b/,
    );
  });

  it("installs the tools before the key is there, and takes the key away at the end", () => {
    const sign = job("sign");
    expect(sign.indexOf("apt-get install")).toBeGreaterThan(-1);
    expect(sign.indexOf("apt-get install")).toBeLessThan(
      sign.indexOf("APT_SIGNING_KEY"),
    );
    expect(sign).toMatch(/trap '.*rm -rf -- "\$GNUPGHOME"' EXIT/);
  });

  it("tests and publishes the signed files, never the others", () => {
    const artifact = (action: string, name: string) =>
      new RegExp(`${action}-artifact[^\\n]*\\n\\s+with:\\n\\s+name: ${name}\\n`);
    expect(job("build")).toMatch(artifact("upload", "unsigned"));
    expect(job("sign")).toMatch(artifact("upload", "release"));
    for (const name of ["verify", "draft"])
      expect(job(name)).toMatch(artifact("download", "release"));
  });

  it("puts the signed file's checksum in place of the old one, and checks the list again", () => {
    const sign = job("sign");
    const at = [
      "scripts/sign-rpm.sh",
      "sed -i",
      "          sha256sum --check --strict SHA256SUMS",
    ].map((text) => sign.lastIndexOf(text));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe("publish-apt.yml", () => {
  it("adds the RPM of the release, checked, and commits both repositories", () => {
    const at = [
      "--pattern 'CLeanux-[0-9]*.rpm'",
      "sha256sum --check",
      "rpm/x86_64/",
      "build-rpm-repo.sh",
      "git add pool dists rpm media",
    ].map((text) => publish.indexOf(text));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});
