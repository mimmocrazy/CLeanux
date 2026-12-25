/**
 * Phase 68 — the licences of everything inside the packages travel with them.
 *
 * The real list is checked against `cargo tree`, which finds the linked crates in its own way;
 * the refusals are checked on a small invented project with a stand-in for `cargo`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const work = mkdtempSync(join(tmpdir(), "cleanux-notices-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("the notices of the real build", () => {
  let notices = "";
  beforeAll(() => {
    const output = join(work, "THIRD-PARTY-NOTICES");
    execFileSync("node", ["scripts/third-party-notices.mjs", output], {
      cwd: root,
    });
    notices = readFileSync(output, "utf8");
    expect(statSync(output).mode & 0o777).toBe(0o644);
  }, 240_000);

  it("names every crate that is linked, with its licence, and gives each a text", () => {
    const tree = execFileSync(
      "cargo",
      // prettier-ignore
      ["tree", "--color", "never", "--locked", "--workspace", "-e", "normal", "--prefix", "none", "--target",
       "x86_64-unknown-linux-gnu", "--format", "{p}|{l}"],
      { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 },
    );
    const linked = new Set(
      tree
        .split("\n")
        .filter((line) => line && !line.includes(`(${root}`))
        .map((line) => line.replace(/ \(proc-macro\)| \(\*\)/g, "")),
    );
    expect(linked.size).toBeGreaterThan(200);
    const [lists, ...texts] = notices.split("Only in the AppImage\n");
    const headings = texts.join("").replace(/\s+/g, " ");
    for (const line of linked) {
      const [crate, licence] = line.split("|");
      const label = crate.replace(" v", " ");
      expect(lists).toContain(`\n${label}\n    ${licence}\n    https://`);
      expect(headings).toContain(label);
    }
  }, 240_000);

  it("carries our own licence and the full text of each family in use", () => {
    expect(notices).toContain(read("LICENSE").trim());
    for (const title of [
      "SIL OPEN FONT LICENSE Version 1.1",
      "Mozilla Public License Version 2.0",
      "Copyright (c) 2016 Dropbox, Inc.",
      "Copyright (C) 2022 OpenByte",
      "* squashfuse, licensed under the terms of",
    ]) {
      expect(notices.replace(/[\s=]+/g, " ")).toContain(title);
    }
  });
});

describe("a component without its licence", () => {
  const text = "Permission is hereby granted. ".repeat(30);
  function project(name: string, files: Record<string, string>) {
    const at = join(work, name);
    const put = (path: string, content: string) => {
      mkdirSync(dirname(join(at, path)), { recursive: true });
      writeFileSync(join(at, path), content);
    };
    for (const path of [
      "scripts/third-party-notices.mjs",
      "packaging/licenses",
      "LICENSE",
    ]) {
      cpSync(join(root, path), join(at, path), { recursive: true });
    }
    const list = /const FRONTEND = \[([^\]]*)\]/.exec(
      read("scripts/third-party-notices.mjs"),
    )![1];
    for (const [, web] of list.matchAll(/'([^']+)'/g)) {
      put(
        `node_modules/${web}/package.json`,
        '{"version":"1.0.0","license":"MIT"}',
      );
      put(`node_modules/${web}/LICENSE`, text);
    }
    put("src/main.ts", "import { mount } from 'svelte';\n");
    put("crate/LICENSE", text);
    const crate = {
      id: "one",
      name: "one",
      version: "1.2.3",
      license: "MIT",
      source: "registry",
      manifest_path: join(at, "crate/Cargo.toml"),
    };
    const metadata = {
      packages: [{ id: "app", name: "app", source: null }, crate],
      workspace_members: ["app"],
      resolve: {
        nodes: [
          { id: "app", deps: [{ pkg: "one", dep_kinds: [{ kind: null }] }] },
          { id: "one", deps: [] },
        ],
      },
    };
    put("bin/metadata.json", JSON.stringify(metadata));
    put(
      "bin/cargo",
      '#!/bin/sh\nexec cat "$(dirname "$0")/metadata.json"\n',
    );
    chmodSync(join(at, "bin/cargo"), 0o755);
    for (const [path, content] of Object.entries(files)) put(path, content);
    const run = spawnSync(
      process.execPath,
      ["scripts/third-party-notices.mjs", "out"],
      {
        cwd: at,
        encoding: "utf8",
        env: { ...process.env, PATH: `${join(at, "bin")}:${process.env.PATH}` },
      },
    );
    return { ...run, out: join(at, "out") };
  }

  it("is written when all is there", () => {
    const { status, out } = project("whole", {});
    expect(status).toBe(0);
    expect(readFileSync(out, "utf8")).toContain("\none 1.2.3\n    MIT\n");
  });

  it("stops the release when a crate has only a pointer to its licence", () => {
    const { status, stderr } = project("pointer", {
      "crate/LICENSE": "Licensed under the MIT license.",
    });
    expect(status).not.toBe(0);
    expect(stderr).toContain("No licence text for: one 1.2.3");
  });

  it("stops the release when the interface imports a package the list does not know", () => {
    const { status, stderr } = project("unlisted", {
      "src/lib/a.ts": "import {\n\tb\n} from '@new/thing/part';\n",
    });
    expect(status).not.toBe(0);
    expect(stderr).toContain("imports @new/thing: add it to FRONTEND");
  });
});

describe("where the notices go", () => {
  it("is every package, and beside the helper that is downloaded alone", () => {
    const { linux } = JSON.parse(read("src-tauri/tauri.conf.json")).bundle;
    for (const format of ["deb", "rpm", "appimage"]) {
      expect(linux[format].files).toHaveProperty(
        ["/usr/share/doc/cleanux/THIRD-PARTY-NOTICES"],
        "../target/release/THIRD-PARTY-NOTICES",
      );
    }
    const release = read(".github/workflows/release.yml");
    expect(
      release.match(/^ +target\/release\/THIRD-PARTY-NOTICES \\$/gm),
    ).toHaveLength(2);
  });
});
