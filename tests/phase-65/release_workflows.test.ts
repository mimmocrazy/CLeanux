/**
 * Phase 65 — nothing becomes public without a person's click. No workflow runs in this suite; these
 * checks prove the files say so.
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const release = read(".github/workflows/release.yml");
const apt = read(".github/workflows/publish-apt.yml");

describe("release.yml", () => {
  it("only ever creates a draft", () => {
    expect(release.match(/gh release create/g)).toHaveLength(1);
    expect(release).toMatch(
      /gh release create "\$GITHUB_REF_NAME" --draft --verify-tag/,
    );
    expect(release).not.toMatch(/gh release (edit|upload)|action-gh-release/);
  });

  it("checks the version, then builds, signs, installs in clean systems, and only then drafts", () => {
    const order = [
      "check-release-version.sh",
      "make build-release",
      "scripts/sign-rpm.sh",
      "smoke-test-packages.sh",
      "smoke-test-installers.sh",
      "gh release create",
    ];
    const at = order.map((step) => release.indexOf(step));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(release).toMatch(/\n {2}sign:[\s\S]*?needs: build/);
    expect(release).toMatch(/\n {2}verify:[\s\S]*?needs: sign/);
    expect(release).toMatch(/draft:[\s\S]*?needs: verify/);
  });

  it("can write in the last job alone, and restores no cache", () => {
    expect(release).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(release.match(/contents: write/g)).toHaveLength(1);
    expect(release.indexOf("contents: write")).toBeGreaterThan(
      release.indexOf("\n  draft:"),
    );
    expect(release).not.toMatch(/actions\/cache|rust-cache|cache: npm/);
  });
});

describe("publish-apt.yml", () => {
  it("starts when a release is published, not when a tag is pushed or a build ends", () => {
    const triggers = apt.slice(
      apt.indexOf("\non:"),
      apt.indexOf("\npermissions:"),
    );
    expect(triggers).toMatch(/release:\n {4}types: \[published\]/);
    expect(triggers).not.toMatch(/push:|workflow_run:|created|prereleased/);
  });

  it("checks the package before adding it, and refuses a draft", () => {
    expect(apt.indexOf("sha256sum --check")).toBeGreaterThan(-1);
    expect(apt.indexOf("sha256sum --check")).toBeLessThan(
      apt.indexOf("Add the new .deb"),
    );
    expect(apt).toContain("--json isDraft");
  });

  it("writes with a key that opens the APT repository only", () => {
    expect(apt).toContain("ssh-key: ${{ secrets.CLEANUX_APT_DEPLOY_KEY }}");
    expect(apt).not.toMatch(/contents: write|_TOKEN \}\}/);
  });
});

describe("every workflow", () => {
  for (const name of readdirSync(join(root, ".github/workflows"))) {
    const workflow = read(`.github/workflows/${name}`);

    it(`${name}: actions are pinned to a commit`, () => {
      for (const [, action] of workflow.matchAll(/uses: (\S+)/g)) {
        expect(action).toMatch(/@[0-9a-f]{40}$/);
      }
    });

    it(`${name}: no expression is pasted into a shell command`, () => {
      for (const [, script] of workflow.matchAll(
        /run: (\|\n(?:(?: {10}.*)?\n)+|.*)/g,
      )) {
        expect(script).not.toMatch(
          /\$\{\{ *(github\.event|inputs|secrets|steps)/,
        );
      }
    });
  }
});

describe("check-release-version.sh", () => {
  const copy = mkdtempSync(join(tmpdir(), "cleanux-version-"));
  afterAll(() => rmSync(copy, { recursive: true }));
  const files = [
    "Cargo.toml",
    "Cargo.lock",
    "package.json",
    "package-lock.json",
    "src-tauri/tauri.conf.json",
    "packaging/linux/org.cleanux.app.metainfo.xml",
  ];
  for (const file of [...files, "scripts/check-release-version.sh"])
    cpSync(join(root, file), join(copy, file));
  const run = (tag: string) => {
    try {
      return execFileSync(
        "bash",
        [join(copy, "scripts/check-release-version.sh"), tag],
        { encoding: "utf8", stdio: "pipe" },
      ).trim();
    } catch {
      return "refused";
    }
  };
  const version = JSON.parse(read("package.json")).version as string;

  it("accepts the tag of the version in the files", () =>
    expect(run(`v${version}`)).toBe(version));

  it("refuses other tags", () => {
    for (const tag of [
      "v99.0.0",
      version,
      `v${version}-rc1`,
      `v${version}; id`,
    ])
      expect(run(tag)).toBe("refused");
  });

  it.each(files)("refuses when %s was forgotten", (file) => {
    const before = readFileSync(join(copy, file), "utf8");
    writeFileSync(
      join(copy, file),
      before.replaceAll(`"${version}"`, '"0.0.1"'),
    );
    expect(run(`v${version}`)).toBe("refused");
    writeFileSync(join(copy, file), before);
  });
});

describe("README", () => {
  it("gives the same address the release publishes the installer at", () => {
    expect(read("README.md")).toContain(
      "https://github.com/mimmocrazy/CLeanux/releases/latest/download/install.sh | bash",
    );
    expect(release).toMatch(
      /cp target\/release\/bundle[\s\S]*?scripts\/install\.sh/,
    );
  });
});

describe("processes.rs", () => {
  it("runs gsettings by its full path", () => {
    const source = read("src-tauri/src/processes.rs");
    expect(source).toContain('"/usr/bin/gsettings"');
    expect(source).not.toContain('Command::new("gsettings")');
  });
});
