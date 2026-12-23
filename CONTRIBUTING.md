# Contributing to CLeanux

Thank you for your interest in contributing to CLeanux.

## Architecture & Security Principles

1. **Least Privilege**: The desktop GUI runs strictly as an unprivileged user process. It never runs as root.
2. **Strict Protocol Validation**: Any privileged action (package operations, system cache cleanup, process termination) is routed to `cleanux-helper` via `pkexec` through the strictly typed, bounded `cleanux-protocol`. The helper never executes arbitrary shell commands.
3. **Test-Driven Reliability**: Every new feature or bug fix must include automated tests (`cargo test` for Rust crates, `npm test` for the Svelte frontend). Untested behavior is considered unverified behavior.

## Development Setup

### System Prerequisites

Ensure you have Rust (1.92 or newer) and Node.js (22 or newer) installed.

**Ubuntu / Debian:**
```bash
sudo apt install -y build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev \
  libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev
```

**Fedora:**
```bash
sudo dnf install -y gcc pkg-config webkit2gtk4.1-devel gtk3-devel \
  libappindicator-gtk3-devel librsvg2-devel openssl-devel libxdo-devel
```

**Arch Linux:**
```bash
sudo pacman -S --needed base-devel webkit2gtk-4.1 gtk3 \
  libappindicator-gtk3 librsvg openssl libxdo
```

### Running Locally

Install npm dependencies and launch the dev environment:

```bash
npm install
make dev
```

### Quality Gate & Tests

Before opening a pull request, verify that the full test suite and linters pass cleanly:

```bash
make check      # Runs cargo clippy, cargo test, and frontend vitest
```

## Pull Request Guidelines

1. **Branching**: Create a concise feature branch off `main` (e.g. `feat/my-feature` or `fix/issue-description`).
2. **Commit Style**: Use [Conventional Commits](https://www.conventionalcommits.org/):
   - `feat(...)`: New user-facing feature or enhancement
   - `fix(...)`: Bug fix
   - `docs(...)`: Documentation improvements
   - `refactor(...)`: Internal code cleanups without behavior changes
   - `chore(...)`: Dependencies, packaging, CI updates
3. **Privileged Actions**: If you plan to add a new privileged action to `cleanux-helper`, open an issue first to discuss the threat model, argument validation, and safety invariants.
4. **CI Verification**: Ensure GitHub Actions pass on your branch.
