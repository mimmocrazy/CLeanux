<p align="center">
  <img src="assets/logo.png" width="120" alt="CLeanux logo">
</p>

<h1 align="center">CLeanux</h1>

<p align="center"><strong>CLeanux shows what fills your Linux computer, and removes only what you choose.</strong></p>

<p align="center">
  <a href="https://cleanux.pages.dev/?r=github#download"><img src="assets/button-download.svg" height="52" alt="Download"></a>
  &nbsp;
  <a href="https://cleanux.pages.dev/?r=github#demo"><img src="assets/button-try.svg" height="52" alt="Try it in your browser"></a>
  &nbsp;
  <a href="https://cleanux.pages.dev/?r=github"><img src="assets/button-website.svg" height="52" alt="Website"></a>
</p>

<p align="center">
  <a href="https://cleanux.pages.dev/?r=github#demo"><img src="assets/loop.webp" width="1200" alt="Disk usage opens folder by folder down to the largest videos. Then Cleaner selects 13 items, shows the list with its total of 6.3 GB, and deletes them only after a confirmation."></a>
</p>

<p align="center">
  <a href="https://cleanux.pages.dev/?r=github#download"><img src="https://img.shields.io/github/v/release/mimmocrazy/CLeanux" alt="Latest release"></a>
  <a href="https://github.com/mimmocrazy/CLeanux/actions/workflows/ci.yml"><img src="https://github.com/mimmocrazy/CLeanux/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License: Apache 2.0"></a>
</p>

A free, open source and maintained alternative to [Stacer](https://github.com/oguzhaninan/Stacer), whose last release is from 2019, for Ubuntu, Debian, Fedora and Arch. If you come from a Mac, it is also an alternative to CleanMyMac, which does not run on Linux. No account, no ads, no paid version.

## What it shows

One window, seven sections. Every large coloured shape is something on your computer, drawn to scale from a measured figure.

- **Home:** what fills the disk, what can be freed, pending updates, and live CPU, memory, disk and network.
- **Applications:** running processes grouped by application, installed applications by size, login apps, and services.
- **Disk usage:** where the space went, folder by folder, including what could not be measured.
- **Cleaner:** caches, Trash, package downloads, settings left by removed packages, old Snap revisions, unused Flatpak runtimes, large files, and forgotten build folders such as `node_modules`, `target` and `.venv`.
- **Updates:** APT, DNF, Pacman, Snap, Flatpak, Homebrew and the system image of Silverblue and Bluefin in one place, with the reason when a package is held back or still rolling out.
- **Ports:** which programs are listening, and which of them can be reached from outside this computer.
- **Docker:** containers by memory or CPU, live logs, stacks, and the space that images and volumes can give back.

**[See it on the website](https://cleanux.pages.dev/?r=github)**, with the trailer and a demo to click through. The demo and the animation above use sample data.

## Install

**[Download it from the website](https://cleanux.pages.dev/?r=github#download)**, then open the `.deb` or `.rpm` with your software store, or run the command in the folder of the download:

| Your system | Command |
|---|---|
| **Ubuntu, Debian** and derivatives | `sudo apt install ./CLeanux_amd64.deb` |
| **Fedora** | `sudo dnf install ./CLeanux_x86_64.rpm` |
| **Bluefin, Silverblue, Bazzite** | `brew install --cask mimmocrazy/tap/cleanux` |
| **Arch** and derivatives | `chmod +x CLeanux_amd64.AppImage`, then open it |

- **Needs** an x86-64 computer with glibc 2.39 or newer: Ubuntu 24.04, Debian 13, Fedora 40 and later.
- **Updates:** the DEB and the RPM add CLeanux's signed repository, so new versions arrive with the system's. Removing CLeanux removes the repository too.
- **AppImage:** on its own it can look at everything. Cleaning system files and installing updates also need the administrator helper, which the installer below adds.

<details>
<summary>Direct links and checksums</summary>

[DEB](https://github.com/mimmocrazy/CLeanux/releases/latest/download/CLeanux_amd64.deb), [RPM](https://github.com/mimmocrazy/CLeanux/releases/latest/download/CLeanux_x86_64.rpm), [AppImage](https://github.com/mimmocrazy/CLeanux/releases/latest/download/CLeanux_amd64.AppImage), and the [SHA256SUMS](https://github.com/mimmocrazy/CLeanux/releases/latest/download/SHA256SUMS) of every file.

</details>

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
<summary>Use Homebrew, for Bluefin, Silverblue and Bazzite</summary>

```sh
brew install --cask mimmocrazy/tap/cleanux
```

The first time, Homebrew asks whether you trust the cask: answer `y`. It asks for your password when it installs, updates or removes CLeanux, because the part that runs as administrator goes in `/usr/local`. Update with `brew upgrade --cask cleanux`, remove with `brew uninstall --cask cleanux`. Without Homebrew, the installer below works there too.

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
- Source and release files: https://github.com/mimmocrazy/CLeanux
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
