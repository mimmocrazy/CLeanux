# Local release check. Supply only a git archive as the build context.
FROM node:22-bookworm-slim AS node
FROM rust:1-bookworm AS rust
FROM ubuntu:24.04 AS build
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates build-essential pkg-config git file curl wget xz-utils \
    libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
    librsvg2-dev libssl-dev libxdo-dev patchelf libfuse2t64 \
    desktop-file-utils squashfs-tools python3 && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
COPY --from=rust /usr/local/rustup /usr/local/rustup
COPY --from=rust /usr/local/cargo/bin /usr/local/cargo/bin
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && \
    mkdir /src /out && chown ubuntu:ubuntu /src /out
ENV PATH="/usr/local/cargo/bin:${PATH}" RUSTUP_HOME=/usr/local/rustup \
    CARGO_BUILD_JOBS=3 CI=true APPIMAGE_EXTRACT_AND_RUN=1 HOME=/home/ubuntu
USER ubuntu
WORKDIR /src
COPY --chown=ubuntu:ubuntu package*.json ./
RUN node --version && rustc --version && npm ci --no-fund --no-audit
# Separate compilation, bundling and final corrections so a packaging retry
# can use the existing binaries and the original unsigned bundles.
COPY --chown=ubuntu:ubuntu Cargo.* Makefile index.html svelte.config.js tsconfig.json vite.config.ts ./
COPY --chown=ubuntu:ubuntu assets/ assets/
COPY --chown=ubuntu:ubuntu crates/ crates/
COPY --chown=ubuntu:ubuntu src/ src/
COPY --chown=ubuntu:ubuntu src-tauri/ src-tauri/
COPY --chown=ubuntu:ubuntu packaging/ packaging/
RUN sha256sum Cargo.lock package-lock.json >/tmp/locks && \
    cargo fetch --locked --target x86_64-unknown-linux-gnu && \
    touch node_modules && make compile-release && sha256sum -c /tmp/locks
COPY --chown=ubuntu:ubuntu scripts/bundle-linux.mjs scripts/
RUN make bundle-release && sha256sum -c /tmp/locks
COPY --chown=ubuntu:ubuntu scripts/fix-deb-package-name.sh scripts/normalize-appimage.sh scripts/
RUN make normalize-deb normalize-appimage
RUN cp target/release/cleanux target/release/cleanux-helper \
    target/release/bundle/deb/*.deb target/release/bundle/rpm/*.rpm \
    target/release/bundle/appimage/*.AppImage packaging/install-helper.sh \
    packaging/polkit/org.cleanux.helper.policy /out/ && cd /out && \
    sha256sum cleanux cleanux-helper *.deb *.rpm *.AppImage install-helper.sh *.policy > SHA256SUMS
FROM scratch
COPY --from=build /out/ /
