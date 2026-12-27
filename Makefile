# CLeanux — one entry point for a project that is half Rust and half TypeScript.
#
# Without this, the same commands live in package.json, in the CI workflow that retypes
# them, and in the smoke-test scripts — three copies free to drift apart. Here they are
# written once and CI calls the same targets a developer does, so "it passed locally"
# means something.
#
# npm is not replaced, only wrapped: vite, vitest and the Tauri CLI are npm binaries.

SHELL := /bin/bash
.DEFAULT_GOAL := help

# Where the privileged helper and its polkit policy are installed. Kept here rather than
# buried in a test script because Phase 10 packaging needs exactly these paths.
HELPER_DIR    ?= /usr/libexec/cleanux
HELPER_BIN    ?= $(HELPER_DIR)/cleanux-helper
POLICY_DIR    ?= /usr/share/polkit-1/actions
POLICY_FILE   ?= org.cleanux.helper.policy

# The help is written flows-first on purpose. A flat list of targets answers "what can
# this project do", which nobody asks; the real question is "I am at this point, what do I
# run now". The alphabetical inventory is still there, underneath, for when the answer is
# already known.
.PHONY: help
help: ## Show this help
	@echo
	@echo -e "  \033[1mCLeanux\033[0m — make <target>.  Start with \033[36mmake dev\033[0m."
	@echo
	@echo -e "\033[1m  FLOWS — follow these in order\033[0m"
	@echo
	@echo -e "  \033[33mFirst time on this machine\033[0m"
	@echo -e "      1. \033[36mmake install\033[0m        frontend dependencies (once)"
	@echo -e "      2. \033[36mmake dev\033[0m            the app window opens; leave it running"
	@echo
	@echo -e "  \033[33mSeeing it work without the UI\033[0m"
	@echo -e "      \033[36mmake list\033[0m              the grouped application list, printed to the terminal"
	@echo
	@echo -e "  \033[33mBefore committing\033[0m"
	@echo -e "      1. \033[36mmake fmt\033[0m            apply Rust formatting"
	@echo -e "      2. \033[36mmake check\033[0m          exactly what CI runs — green here means green there"
	@echo
	@echo -e "  \033[33mClosing a phase\033[0m  (the full rule: .claude/skills/phase-gate/SKILL.md)"
	@echo -e "      1. \033[36mmake check\033[0m          every phase, not just the current one"
	@echo -e "      2. \033[36mmake dev\033[0m            then walk the phase's smoke test by hand — a human is"
	@echo    "                                required for these, CI cannot run them:"
	@echo -e "                                  \033[36mtests/phase-0/smoke-test-window.md\033[0m"
	@echo -e "                                  \033[36mtests/phase-1/smoke-test-process-manager.md\033[0m"
	@echo    "      3. update docs/phases/, then commit and tag phase-N-name"
	@echo
	@echo -e "  \033[33mExercising the privileged helper\033[0m  (touches the real system, asks first)"
	@echo -e "      1. \033[36mmake install-helper\033[0m    install the binary and polkit policy (sudo)"
	@echo -e "      2. \033[36mmake smoke-pkexec\033[0m      full round trip through pkexec"
	@echo -e "      3. \033[36mmake uninstall-helper\033[0m  put the system back as it was"
	@echo
	@echo -e "      \033[36mmake check-live\033[0m         check, plus the tests that reach the real systemd."
	@echo    "                                Asks for a password and changes a unit on this"
	@echo -e "                                machine. \033[36mmake check\033[0m never does either."
	@echo
	@echo -e "\033[1m  ALL TARGETS\033[0m"
	@awk 'BEGIN {FS = ":.*?## "} \
		/^##@ / { printf "\n  \033[33m%s\033[0m\n", substr($$0, 5); next } \
		/^[a-zA-Z_-]+:.*?## / { printf "      \033[36m%-18s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo

##@ Development
# --- Development ------------------------------------------------------------------

.PHONY: install
install: node_modules ## Install frontend dependencies

node_modules: package.json package-lock.json
	npm install
	@touch node_modules

.PHONY: dev
dev: node_modules ## Run the app in development
	npm run tauri dev

.PHONY: build
build: node_modules ## Build the frontend bundle
	npm run build

.PHONY: build-release
build-release: compile-release ## Build the DEB, AppImage and RPM release bundles
	$(MAKE) bundle-release
	$(MAKE) normalize-deb
	$(MAKE) normalize-appimage

.PHONY: compile-release
compile-release: node_modules
	# cleanux-helper is a sibling package, never linked into the cleanux (src-tauri) binary, so
	# `tauri build` never compiles it as a side effect — it has to be built explicitly first so
	# tauri.conf.json's `bundle.linux.deb.files` has something to copy into the .deb.
	cargo build --release -p cleanux-helper
	npm run tauri build -- --no-bundle

.PHONY: bundle-release
bundle-release:
	node scripts/third-party-notices.mjs target/release/THIRD-PARTY-NOTICES
	node scripts/bundle-linux.mjs

.PHONY: normalize-appimage
normalize-appimage:
	@version=$$(node -p 'require("./src-tauri/tauri.conf.json").version') && \
	bash scripts/normalize-appimage.sh target/release/bundle/appimage/CLeanux_"$$version"_*.AppImage

.PHONY: normalize-deb
normalize-deb:
	@set -eu; \
	version=$$(node -p 'require("./src-tauri/tauri.conf.json").version'); \
	debs=(target/release/bundle/deb/CLeanux_"$$version"_*.deb); \
	[[ $${#debs[@]} == 1 && -f "$${debs[0]}" ]]; \
	fixed=$$(scripts/fix-deb-package-name.sh "$${debs[0]}" cleanux); \
	mv -- "$$fixed" "$${debs[0]}"

.PHONY: list
list: ## Print the grouped application list from the live /proc (development aid)
	cargo run -q -p cleanux-procs --example list

##@ Tests and checks
# --- Tests and checks -------------------------------------------------------------

# tauri-build needs the frontend bundle to exist before the app crate will compile, so
# every Rust target depends on it. Forgetting this is a confusing failure to debug.
.PHONY: test
test: test-rust test-frontend test-shell ## Run the whole suite, every phase

.PHONY: test-rust
test-rust: dist ## Backend tests only
	cargo nextest run --workspace

.PHONY: test-frontend
test-frontend: node_modules ## Frontend tests only
	npx vitest run

# Behavioral tests for standalone shell scripts (scripts/install.sh, packaging/*.sh) that
# vitest's static-assertion tests can't exercise — each is a self-contained executable under
# tests/phase-*/ that mocks its own external commands (curl, etc.) and reports its own
# pass/fail count. Phase 43's install-helper.sh coverage stays a vitest static assertion since
# it never shells out to anything worth mocking; install.sh does, so its coverage is here
# (tests/phase-65/installer.sh).
#
# `smoke-test-*.sh` is excluded on purpose: that prefix marks a manual, human-supervised test
# (tests/phase-0/smoke-test-pkexec.sh needs a real interactive polkit password prompt and
# genuinely changes a unit on this machine) with its own dedicated target below
# (`smoke-pkexec`) — sweeping it in here would make `make check` silently prompt for a
# password, which is exactly what that target exists to prevent.
.PHONY: test-shell
test-shell: ## Behavioral tests for install/packaging shell scripts
	@for t in tests/phase-*/*.sh; do \
		[ -f "$$t" ] || continue; \
		case "$$(basename "$$t")" in \
			smoke-test-*) continue ;; \
		esac; \
		echo "--- $$t ---"; \
		bash "$$t" || exit 1; \
	done

# A handful of tests prove the helper's guards are not so broad that nothing is ever
# changeable, which means letting the request through to the real systemd. That raises a polkit
# password dialog and would genuinely change a unit on this machine, so `make check` skips them
# and this target opts in. See tests/support/live.rs.
.PHONY: test-live
test-live: dist ## Backend tests that talk to the real system — raises a polkit password prompt
	@echo "These reach the real systemd: expect a password prompt, and a real unit change."
	CLEANUX_LIVE_SYSTEMD=1 cargo nextest run --workspace

.PHONY: check-live
check-live: check test-live ## Everything CI runs, plus the tests that touch this machine

.PHONY: test-watch
test-watch: node_modules ## Frontend tests, re-running on change
	npx vitest

.PHONY: test-e2e
test-e2e: build-release test-e2e-prebuilt ## Real E2E: WebDriver + tauri-driver against the release build (needs a display or xvfb-run)

# CI builds the release bundle once in its own job and hands this target the binary via an
# artifact download, rather than paying for a second from-scratch `cargo build --release` in
# the e2e job — that duplication used to be the single biggest contributor to CI wall-clock
# time. `test-e2e` above is the same suite for local dev, which builds first.
.PHONY: test-e2e-prebuilt
test-e2e-prebuilt: ## Real E2E against an already-built target/release/cleanux (used by CI; see test-e2e)
	cd tests/phase-12-e2e-qa && npm test

dist: node_modules $(shell find src index.html -type f 2>/dev/null)
	npm run build

.PHONY: lint
lint: dist check-versions ## Formatting, clippy and licence/advisory checks, exactly as CI enforces them
	cargo fmt --all --check
	cargo clippy --workspace --all-targets -- -D warnings
	cargo deny check
	npx svelte-check --tsconfig ./tsconfig.json
	npx tsc --noEmit -p tests/phase-12-e2e-qa
	node tests/phase-62/webdriver.test.mjs

.PHONY: check-versions
check-versions: ## Fail if package.json, Cargo.toml and tauri.conf.json disagree on version
	node scripts/check-versions.mjs

.PHONY: fmt
fmt: ## Apply Rust formatting
	cargo fmt --all

.PHONY: audit
audit: ## Check dependencies for known vulnerabilities (RustSec)
	cargo audit --deny warnings

.PHONY: deny
deny: ## Check licences, advisories and duplicate crates
	cargo deny check

.PHONY: check
check: lint audit test ## Everything CI runs. Green here means green there.

##@ Design review
# --- Design review ----------------------------------------------------------------

# Phase 61's render → critique → fix loop. Both harnesses drive a real WebKitGTK — the engine
# the Tauri window uses — inside a virtual X display, so they need neither a desktop session nor
# a focused window, and both write PNGs under target/visual/ (git-ignored). Neither is part of
# `make check`: a screenshot is reviewed by eye, not asserted.
# X11 by name: on a Wayland desktop GTK would open these windows there, on the screen of whoever is
# working, and a locked session never draws them.
VISUAL_RUN := GDK_BACKEND=x11 NO_AT_BRIDGE=1 GTK_A11Y=none xvfb-run -a -s "-screen 0 2000x4000x24" dbus-run-session node

.PHONY: gallery
gallery: node_modules ## Screenshot the design gallery (tokens, primitives, view states) to target/visual/gallery/
	$(VISUAL_RUN) tests/phase-61/visual/gallery.mjs

.PHONY: gallery-dev
gallery-dev: node_modules ## Serve the design gallery at http://localhost:1430 for a live look
	npx vite --config vite.gallery.config.ts

.PHONY: shots
shots: node_modules ## Screenshot every screen of a fresh release build, both themes, two sizes, to target/visual/shots/
	npm run tauri build -- --no-bundle
	$(VISUAL_RUN) tests/phase-61/visual/tour.mjs

.PHONY: narrow
narrow: node_modules ## Walk every screen, tab and dialog at 640 to 1440 px, in English and in Italian; fails if a name or a title is cut
	$(VISUAL_RUN) tests/phase-74/narrow/narrow.mjs
	NARROW_LANG=it $(VISUAL_RUN) tests/phase-74/narrow/narrow.mjs

##@ The privileged helper
# --- The privileged helper --------------------------------------------------------

.PHONY: install-helper
install-helper: ## Install the helper and polkit policy (needs sudo)
	cargo build --release -p cleanux-helper
	sudo install -d -m 0755 $(HELPER_DIR)
	@# pkexec refuses to run a binary that is not root-owned and not writable only by
	@# root — the ownership below is a security requirement, not tidiness.
	sudo install -m 0755 -o root -g root target/release/cleanux-helper $(HELPER_BIN)
	sudo install -m 0644 -o root -g root packaging/polkit/$(POLICY_FILE) $(POLICY_DIR)/$(POLICY_FILE)
	@echo "Installed. Verify polkit sees it: pkaction --action-id org.cleanux.helper.execute"

.PHONY: uninstall-helper
uninstall-helper: ## Remove the helper and polkit policy (needs sudo)
	sudo rm -f $(HELPER_BIN) $(POLICY_DIR)/$(POLICY_FILE)
	-sudo rmdir $(HELPER_DIR) 2>/dev/null
	@echo "Removed."

.PHONY: smoke-pkexec
smoke-pkexec: ## Manual: full pkexec round trip through the helper (needs sudo)
	bash tests/phase-0/smoke-test-pkexec.sh

##@ Housekeeping
# --- Housekeeping -----------------------------------------------------------------

.PHONY: clean
clean: ## Remove build output
	cargo clean
	rm -rf dist node_modules
