<p align="center">
  <img src="assets/logo.png" width="140" alt="CLeanux Logo">
</p>

<h1 align="center">CLeanux</h1>
<p align="center"><strong>Your Linux system. Clean and transparent.</strong></p>

<p align="center">
  <a href="https://github.com/mimmocrazy/CLeanux/actions/workflows/ci.yml"><img src="https://github.com/mimmocrazy/CLeanux/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/mimmocrazy/CLeanux/releases/latest"><img src="https://img.shields.io/github/v/release/mimmocrazy/CLeanux" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License: Apache 2.0"></a>
  <img src="https://img.shields.io/badge/platform-Debian%20%7C%20Ubuntu%20%7C%20Fedora%20%7C%20Arch-E95420" alt="Platform: Debian, Ubuntu, Fedora, Arch">
  <img src="https://img.shields.io/badge/rust-1.92%2B-orange" alt="Rust 1.92+">
</p>

<p align="center">
  <a href="#features">Features</a> •
  <a href="#why-cleanux">Why CLeanux</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#installation">Installation</a> •
  <a href="#building-from-source">Building</a> •
  <a href="#contributing">Contributing</a>
</p>

---

Most "system cleaners" on Linux ask for blind trust: a single button, full root privileges, and fabricated numbers.

CLeanux is an open-source system manager and cleaner built on zero trust and complete transparency. It inspects what is actually consuming your storage and resources, shows verified byte-level metrics with instant previews, and asks for confirmation before touching anything. The user interface **never runs as root**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/home-dark.webp">
  <img src="assets/screenshots/home-light.webp" alt="Home: the disk drawn to scale, with the 6.3 GB that can be freed lifted out of it, and live CPU, memory, disk and network">
</picture>

<sub>The screenshots use sample data.</sub>

## Features

One window, seven sections. Every large coloured shape is something on your computer, drawn to scale from a measured figure.

- **Home**: what fills the disk, what can be freed, pending updates, and live CPU, memory, disk and network.
- **Applications**: running processes grouped by application, installed applications by size, login apps, and services.
- **Disk usage**: where the space went, folder by folder, including what could not be measured.
- **Cleaner**: caches, Trash, package downloads, orphaned configuration, old Snap revisions, unused Flatpak runtimes, large files, and forgotten build folders such as `node_modules`, `target` and `.venv`.
- **Updates**: APT, DNF, Pacman, Snap and Flatpak in one place, with the reason when a package is held back or still rolling out.
- **Ports**: which programs are listening, and which of them can be reached from outside this computer.
- **Docker**: containers by memory or CPU, live logs, stacks, and the space that images and volumes can give back.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/disk-dark.webp">
  <img src="assets/screenshots/disk-light.webp" alt="Disk usage: a mosaic of folders, each tile as large as its size" width="49%">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/running-dark.webp">
  <img src="assets/screenshots/running-light.webp" alt="Running applications: memory over the last two minutes, one band per application" width="49%">
</picture>
</p>
<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/cleaner-dark.webp">
  <img src="assets/screenshots/cleaner-light.webp" alt="Cleaner: every item with its path, its size and what happens after it is deleted" width="49%">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/ports-dark.webp">
  <img src="assets/screenshots/ports-light.webp" alt="Ports: which program holds each port, and whether it can be reached from outside" width="49%">
</picture>
</p>
<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/docker-dark.webp">
  <img src="assets/screenshots/docker-light.webp" alt="Docker: containers sized by the memory they use" width="49%">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/updates-dark.webp">
  <img src="assets/screenshots/updates-light.webp" alt="Updates: ready to install, being rolled out, and held back" width="49%">
</picture>
</p>

## Why CLeanux

| | Typical "one-click cleaner" | CLeanux |
|---|---|---|
| **Deletion** | One button, trust required | Preview first, categorized and quantified, every time |
| **Privilege model** | The whole app often runs as root, or shells out with `sudo` | The UI **never** runs privileged; a separate helper executes one typed action from a closed whitelist — see [Architecture](#architecture) |
| **Numbers on screen** | Rounded, optimistic, sometimes fabricated | Real `st_blocks` disk usage, hard links counted once, unreadable paths shown as *"cannot see"* rather than silently zeroed |
| **What it can do** | However far a shell string reaches | Exactly as far as the `Action` enum reaches — grep the source, that's the whole list |
| **Package ecosystem** | Distro-locked, or does blind `rm -rf` that breaks package trees | Native multi-distro support (APT, DNF, Pacman, Snap, Flatpak) reading official status databases |
| **Developer storage** | Ignores gigabytes of build artifacts | Bounded scans for forgotten `node_modules`, `target`, and `.venv` directories under `$HOME` |

## Architecture

CLeanux is engineered around **zero-trust privilege separation**. The graphical user interface **never runs as root**.

### Security Model

- **Unprivileged Inspection**: All system telemetry, process tables, `/proc/net` sockets, and developer caches are read by focused, unprivileged Rust crates. Inspecting the system never requests administrator privileges.
- **Typed Action Whitelist (`cleanux-protocol`)**: Elevated capabilities are defined strictly within the `Action` enum. There are no command strings, no `sh -c` invocations, and no generic execution backdoors.
- **Isolated Root Helper (`cleanux-helper`)**: A separate program that `pkexec` starts for one action, and that ends with it. It validates every parameter again, rejects path traversal and symbolic links, records each request in the system log, and answers in JSON.

### Workspace Crates

| Crate | Responsibility |
|---|---|
| `cleanux-procs` | Reads processes and groups them by application with `pidfd`-safe termination |
| `cleanux-net` | Reads listening ports and active sockets from `/proc/net` — states unreadable sockets honestly |
| `cleanux-disk` | Walks directory trees with exact `st_blocks` disk usage without silent permission fails |
| `cleanux-distro` | Probes host distribution family (Debian, Fedora, Arch) and native package manager capabilities |
| `cleanux-dpkg` | Reads dpkg's status database to find packages removed but never purged |
| `cleanux-dnf` | Inspects Fedora DNF cache, advisory updates, and system packages |
| `cleanux-pacman` | Inspects Arch Pacman cache, orphaned packages, and database state |
| `cleanux-snap` | Reads snapd's REST API to find disabled snap revisions occupying disk |
| `cleanux-flatpak` | Finds Flatpak runtimes no installed application still needs |
| `cleanux-cleanup` | Orchestrates multi-distro system cache cleanup, crash dumps, and trash |
| `cleanux-devcache` | Bounded scan for forgotten Node/Rust/Python build directories (`node_modules`, `target`, `.venv`) |
| `cleanux-leftovers` | Finds Snap/Flatpak per-app home directories left behind after app removal |
| `cleanux-bigfiles` | Finds large, unreviewed files under fixed user folders |
| `cleanux-startup` | Reads login apps (XDG autostart entries) and systemd services |
| `cleanux-updates` | Unifies updates across APT, DNF, Pacman, Snap, and Flatpak |
| `cleanux-docker` | Communicates with the local Docker daemon over its UNIX socket |

> Every destructive path (cleanup, purge, uninstall) enforces: **Preview → Explicit Confirmation → Result**. No action can bypass the preview step.

---

## Installation

```sh
curl -fsSL https://github.com/mimmocrazy/CLeanux/releases/latest/download/install.sh | bash
```

It says what it will install and from where, asks, and only then needs your password. Every file it takes from the release is checked against the release's checksums first. It needs an x86-64 system with glibc 2.39 or newer: Ubuntu 24.04, Debian 13, Fedora 40 and later.

| Your system | What you get | Updates | Or download it yourself |
|---|---|---|---|
| **Ubuntu, Debian** and derivatives | Signed APT repository | With the system's own | `CLeanux_*_amd64.deb` |
| **Fedora** | RPM package | Run the command again | `CLeanux-*.x86_64.rpm` |
| **Arch and others** | AppImage, menu entry and administrator helper | Run the command again | `CLeanux_*_amd64.AppImage` |

The files are on the [Releases page](https://github.com/mimmocrazy/CLeanux/releases/latest). The DEB and the RPM are complete. An AppImage on its own can look at everything; cleaning system files and installing updates also need the helper, which the command above installs.

To remove CLeanux, see the list of what goes and confirm:

```sh
curl -fsSL https://github.com/mimmocrazy/CLeanux/releases/latest/download/install.sh | bash -s -- --uninstall
```

<details>
<summary>Add the APT repository by hand</summary>

```sh
sudo curl -fsSLo /usr/share/keyrings/cleanux-archive-keyring.asc \
  https://mimmocrazy.github.io/cleanux-apt/cleanux-archive-keyring.asc
echo "deb [arch=amd64 signed-by=/usr/share/keyrings/cleanux-archive-keyring.asc] https://mimmocrazy.github.io/cleanux-apt stable main" \
  | sudo tee /etc/apt/sources.list.d/cleanux.list
sudo apt update && sudo apt install cleanux
```

</details>

---

## Building from Source

### 1. Prerequisites by Distribution

- **Debian / Ubuntu**:
  ```sh
  sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file libssl-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev
  ```
- **Fedora**:
  ```sh
  sudo dnf install -y webkit2gtk4.1-devel openssl-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel
  ```
- **Arch Linux**:
  ```sh
  sudo pacman -S --needed webkit2gtk-4.1 base-devel openssl gtk3 libappindicator-gtk3 librsvg
  ```

### 2. Build & Run

Requires Rust 1.92+ and Node.js 22+:

```sh
git clone https://github.com/mimmocrazy/CLeanux.git
cd CLeanux
make install         # Install frontend dependencies
make dev             # Run live in development
make build-release   # Produce release .deb, RPM and AppImage bundles
```

---

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) for development guidelines, architecture rules, and testing standards before submitting a pull request.

Found a security problem? Please report it privately: [SECURITY.md](SECURITY.md).

## License

Distributed under the [Apache License 2.0](LICENSE).
