/**
 * Phase 50 — `scripts/install.sh` verifies a SHA256 checksum before ever chmod +x'ing or
 * running the downloaded AppImage.
 *
 * Ordering assertions against the script's own source, the same string-offset technique
 * `install-helper-single-source.test.ts` (Phase 43) already uses to prove a guard runs
 * before the thing it guards.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const scriptPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "scripts",
  "install.sh",
);
const script = readFileSync(scriptPath, "utf8");

const body = (name: string) => {
  const start = script.indexOf(`\n${name}() {`);
  expect(start).toBeGreaterThan(-1);
  return script.slice(start, script.indexOf("\n}", start));
};

// What these lines do when they run is in tests/phase-65/installer.sh.
describe("install.sh (Phase 50): fail-closed checksum gate", () => {
  it("verifies strictly before chmod, before running the AppImage and before installing it", () => {
    const install = body("install_appimage");
    const verify = install.indexOf('fetch_verified "$name"');
    expect(verify).toBeGreaterThan(-1);
    for (const use of ["chmod 755", "--appimage-extract", "install -m 0755"]) {
      expect(install.indexOf(use)).toBeGreaterThan(verify);
    }
  });

  // Since phase 69 the RPM comes from the signed repository, and DNF is the one that checks it.
  it("has DNF verify the RPM against the repository's key", () => {
    const install = body("install_rpm");
    expect(install).toContain("\n\t\tgpgcheck=1\n");
    const key = install.indexOf('"$WORK/key.asc" "$RPM_KEY"');
    expect(key).toBeGreaterThan(-1);
    // "$verb" is install, or upgrade when CLeanux is there already.
    expect(install.indexOf('dnf "$verb" -y cleanux')).toBeGreaterThan(key);
    expect(install).not.toMatch(/nogpgcheck|no-gpgchecks/);
  });

  it("deletes the file and stops on a mismatch", () => {
    const verify = body("fetch_verified");
    expect(verify).toMatch(
      /!= "\$expected" \]\]; then\s+rm -f "\$WORK\/\$name"\s+die /,
    );
  });

  it("stops when the release lists no checksum for the file", () => {
    expect(body("fetch_verified")).toMatch(/\|\| die "no checksum for/);
  });

  it("downloads into a temporary folder, never straight to the destination", () => {
    expect(body("fetch_verified")).not.toContain("BIN_DIR");
    expect(body("main")).toContain('WORK="$(mktemp -d)"');
  });

  it("never starts the app by itself", () => {
    expect(script).not.toMatch(/"\$(APPIMAGE|COMMAND_LINK)" *&(\s|$)/m);
  });
});
