<p align="center">
  <img src="assets/logo.png" width="120" alt="CLeanux logo">
</p>

<h1 align="center">CLeanux</h1>

<p align="center"><strong>CLeanux shows what fills your Linux computer, and removes only what you choose.</strong></p>

<p align="center">
  <a href="https://github.com/mimmocrazy/CLeanux/releases/latest"><img src="https://img.shields.io/github/v/release/mimmocrazy/CLeanux" alt="Latest release"></a>
  <a href="https://github.com/mimmocrazy/CLeanux/actions/workflows/ci.yml"><img src="https://github.com/mimmocrazy/CLeanux/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License: Apache 2.0"></a>
</p>

<p align="center">
  <img src="assets/loop.webp" width="1200" alt="Disk usage opens folder by folder down to the largest videos. Then Cleaner selects 13 items, shows the list with its total of 6.3 GB, and deletes them only after a confirmation.">
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> •
  <a href="https://cleanux.pages.dev/?r=github#demo">Try it in your browser</a> •
  <a href="#what-it-shows">What it shows</a> •
  <a href="#how-it-deletes">How it deletes</a> •
  <a href="https://cleanux.pages.dev/?r=github">Website</a>
</p>

A free, open source and maintained alternative to [Stacer](https://github.com/oguzhaninan/Stacer), whose last release is from 2019, for Ubuntu, Debian, Fedora and Arch. No account, no ads, no paid version.

## Install

| Your system | Download | Then |
|---|---|---|
| **Ubuntu, Debian** and derivatives | [CLeanux_amd64.deb](https://github.com/mimmocrazy/CLeanux/releases/latest/download/CLeanux_amd64.deb) | `sudo apt install ./CLeanux_amd64.deb` |
| **Fedora** | [CLeanux_x86_64.rpm](https://github.com/mimmocrazy/CLeanux/releases/latest/download/CLeanux_x86_64.rpm) | `sudo dnf install ./CLeanux_x86_64.rpm` |
| **Arch and others** | [CLeanux_amd64.AppImage](https://github.com/mimmocrazy/CLeanux/releases/latest/download/CLeanux_amd64.AppImage) | `chmod +x CLeanux_amd64.AppImage`, then open it |

Run the command in the folder of the download, or open the `.deb` or `.rpm` with your software store.

- **Needs** an x86-64 computer with glibc 2.39 or newer: Ubuntu 24.04, Debian 13, Fedora 40 and later.
- **Updates:** the DEB and the RPM add CLeanux's signed repository, so new versions arrive with the system's. Removing CLeanux removes the repository too.
- **AppImage:** on its own it can look at everything. Cleaning system files and installing updates also need the administrator helper, which the installer below adds.
- **Checksums** of every file: [SHA256SUMS](https://github.com/mimmocrazy/CLeanux/releases/latest/download/SHA256SUMS).

<details>
<summary>Add the APT repository by hand</summary>

```sh
sudo curl -fsSLo /usr/share/keyrings/cleanux-archive-keyring.asc \
  https://mimmocrazy.github.io/cleanux-apt/cleanux-archive-keyring.asc
sudo tee /etc/apt/sources.list.d/cleanux.sources <<'EOF'
Types: deb
URIs: https://mimmocrazy.github.io/cleanux-apt
Suites: stable
Components: main
Architectures: amd64
Signed-By: /usr/share/keyrings/cleanux-archive-keyring.asc
EOF
sudo apt update && sudo apt install cleanux
```

</details>

<details>
<summary>Add the Fedora repository by hand</summary>

```sh
sudo curl -fsSLo /etc/pki/rpm-gpg/RPM-GPG-KEY-cleanux \
  https://mimmocrazy.github.io/cleanux-apt/cleanux-archive-keyring.asc
sudo tee /etc/yum.repos.d/cleanux.repo <<'EOF'
[cleanux]
name=CLeanux
baseurl=https://mimmocrazy.github.io/cleanux-apt/rpm/$basearch
enabled=1
gpgcheck=1
repo_gpgcheck=0
gpgkey=file:///etc/pki/rpm-gpg/RPM-GPG-KEY-cleanux
skip_if_unavailable=1
EOF
sudo dnf install cleanux
```

DNF shows the key and asks whether to trust it. Its fingerprint is `1154 BF18 046A A3DA 5A49 1F23 88EE 70E9 C152 E4A9`. After installing from the `.rpm` file, the first `dnf upgrade` in a terminal asks the same, once; the software store does not ask.

</details>

<details>
<summary>Use the installer, also for Arch</summary>

It says what it will install and from where, asks, and only then needs your password. It checks what it downloads: against the key of the signed repository on Ubuntu, Debian and Fedora, against the release's checksums everywhere else. You can [read it first](scripts/install.sh).

```sh
curl -fsSL https://github.com/mimmocrazy/CLeanux/releases/latest/download/install.sh | bash
```

To remove CLeanux, see the list of what goes and confirm:

```sh
curl -fsSL https://github.com/mimmocrazy/CLeanux/releases/latest/download/install.sh | bash -s -- --uninstall
```

On Arch and other systems, run the first command again to update.

</details>

## What it shows

One window, seven sections. Every large coloured shape is something on your computer, drawn to scale from a measured figure. **Home** puts together what fills the disk, what can be freed, pending updates, and live CPU, memory, disk and network.

### Disk usage

Where the space went, folder by folder, including what could not be measured.

<img src="assets/screenshots/disk-light.webp" alt="Disk usage: a mosaic of folders, each tile as large as its size">

### Cleaner

Caches, Trash, package downloads, settings left by removed packages, old Snap revisions, unused Flatpak runtimes, large files, and forgotten build folders such as `node_modules`, `target` and `.venv`.

<img src="assets/screenshots/cleaner-light.webp" alt="Cleaner: every item with its path, its size and what happens after it is deleted">

### Applications

Running processes grouped by application, installed applications by size, login apps, and services.

<img src="assets/screenshots/running-light.webp" alt="Running applications: memory over the last two minutes, one band per application">

### Updates

APT, DNF, Pacman, Snap and Flatpak in one place, with the reason when a package is held back or still rolling out.

<img src="assets/screenshots/updates-light.webp" alt="Updates: ready to install, being rolled out, and held back">

### Ports

Which programs are listening, and which of them can be reached from outside this computer.

<img src="assets/screenshots/ports-light.webp" alt="Ports: which program holds each port, and whether it can be reached from outside">

### Docker

Containers by memory or CPU, live logs, stacks, and the space that images and volumes can give back.

<img src="assets/screenshots/docker-light.webp" alt="Docker: containers sized by the memory they use">

<sub>The animation, the demo and the screenshots use sample data. The whole trailer, 50 seconds:</sub>

https://github.com/user-attachments/assets/12902aa2-b3f8-45e9-a3ec-a48eb452b59d

## How it deletes

- **You see the list first.** Every item with its path and its size, then a confirmation with the total. Nothing is cleaned on a schedule or in the background.
- **The window never runs as administrator.** Looking needs no password.
- **What needs a password goes through a separate small program**, `cleanux-helper`. The system asks for your password, the helper does one action from a closed list, records it in the system log and ends. It cannot be given a command to run: [the list is in the source](crates/cleanux-protocol/src/lib.rs).
- **The helper checks again.** It validates every request itself, and refuses paths outside the expected folders and symbolic links.
- **Sizes are what the disk really uses.** A file with several names counts once, and what could not be read is said, not counted as zero.
- **Deleting is final.** Nothing goes to the Trash. A cache can usually be downloaded again; a large file of yours cannot, so read the list.

<details>
<summary>How the code is divided</summary>

The interface is Svelte and TypeScript, in a [Tauri](https://tauri.app) window. The rest is Rust, one crate for each job:

| Crate | Responsibility |
|---|---|
| `cleanux-protocol` | The closed list of what the administrator helper can be asked to do |
| `cleanux-helper` | The administrator helper: checks each request again, does that one action, and ends |
| `cleanux-procs` | Reads processes and groups them by application with `pidfd`-safe termination |
| `cleanux-net` | Reads listening ports and active sockets from `/proc/net`, and says which it could not read |
| `cleanux-disk` | Walks directory trees with exact `st_blocks` disk usage, and counts what it could not read |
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
| `cleanux-concurrency` | Runs many small reads at once, with a limit |

</details>

## Official addresses

CLeanux is published only here:

- Website: https://cleanux.pages.dev
- Source and downloads: https://github.com/mimmocrazy/CLeanux
- Signed package repository, for `apt` and `dnf` only: `https://mimmocrazy.github.io/cleanux-apt`

Any other site offering a CLeanux download is not ours. The `cleanux` program on crates.io is a different project with the same name.

## Take part

- **Something does not work, a number looks wrong, or you have an idea:** [open an issue](https://github.com/mimmocrazy/CLeanux/issues/new/choose).
- **You want to write code:** [CONTRIBUTING.md](CONTRIBUTING.md).
- **A security problem:** report it privately, as [SECURITY.md](SECURITY.md) says.

## Build from source

Install the [packages for your distribution](CONTRIBUTING.md#system-prerequisites), Rust 1.92 or newer and Node.js 22 or newer, then:

```sh
git clone https://github.com/mimmocrazy/CLeanux.git
cd CLeanux
make install         # frontend dependencies
make dev             # run it while you change it
make build-release   # .deb, .rpm and AppImage
```

## License

[Apache License 2.0](LICENSE). Every package carries the licences of the software it is built from, in `/usr/share/doc/cleanux/THIRD-PARTY-NOTICES`.
