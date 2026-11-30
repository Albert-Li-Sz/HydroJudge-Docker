# syntax=docker/dockerfile:1.7

ARG BASE_IMAGE=debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

FROM ${BASE_IMAGE}
ARG TARGETARCH
# Optional: CN or another region code skips the installer's ipinfo.io lookup.
ARG REGION=
LABEL org.opencontainers.image.title="Hydro independent judge" \
      org.opencontainers.image.description="Hydro judge installed by the official setup.sh --judge mode, with Java 21 and PyPy 3, for linux/amd64"
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
# The official installer requires root with USER and HOME set inside Docker.
ENV USER=root \
    HOME=/root
RUN test "${TARGETARCH}" = amd64 || { echo 'Only linux/amd64 is supported' >&2; exit 1; }
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \
    && rm -rf /var/lib/apt/lists/*

# Kernel parameters belong to the Docker host. Docker build cannot write
# /proc/sys, so the installer's `sysctl -p` is answered by a build-only shim
# that is removed in the same step.
# Nix builds inside Docker build (including under QEMU on non-amd64 builders)
# cannot use the Nix build sandbox or its seccomp filter; this only affects the
# installation step. The runtime go-judge seccomp policy stays enabled.
RUN set -eu; \
    printf '#!/bin/sh\necho "[build] skipped sysctl $*; configure kernel parameters on the Docker host" >&2\n' \
      > /usr/local/sbin/sysctl; \
    chmod 0755 /usr/local/sbin/sysctl; \
    export NIX_CONFIG=$'sandbox = false\nfilter-syscalls = false' REGION="${REGION}"; \
    set +u; \
    LANG=zh . <(curl https://hydro.ac/setup.sh) --judge; \
    set -eu; \
    rm -f /usr/local/sbin/sysctl; \
    export PATH="$HOME/.nix-profile/bin:$PATH"; \
    command -v node yarn go-judge hydro-sandbox hydrojudge >/dev/null \
      || { echo 'The official --judge installer did not complete' >&2; exit 1; }; \
    pm2 kill >/dev/null 2>&1 || true

# The official installer only provides GCC and CPython. Add the other image
# languages and the base tools previously shipped, following Hydro's
# documented `nix-env -iA` method for extra compilers.
COPY nix/ /tmp/hydrojudge-nix/
RUN set -eu; \
    export PATH="$HOME/.nix-profile/bin:$PATH" NIX_CONFIG=$'sandbox = false\nfilter-syscalls = false'; \
    nix-env -iA nixpkgs.jdk21_headless nixpkgs.pypy3 nixpkgs.tini nixpkgs.cacert \
      nixpkgs.findutils nixpkgs.gnugrep nixpkgs.gnused; \
    nix-env -f /tmp/hydrojudge-nix/extras.nix -iA jar identity; \
    nix-collect-garbage -d; \
    rm -rf /tmp/hydrojudge-nix

# The installer's sample judge.yaml, PM2 state and empty site data directories
# are unused: this image runs its own validated entrypoint instead of PM2.
# /opt/judge-rootfs stays as a link so mount.yaml files from 0.1.x still work.
# The output-limit patch reports sandbox output overflow as OLE instead of RE
# and keeps regular-file copy-out at 256 MiB or more. The reliability patch
# fixes upstream reconnect handling (per-site startup retries, single reconnect
# timer, re-login after 401/403, session-bound reporters) and versions the
# compiler cache. Both fail the build when the installer brings changed sources.
# build-info/rootfs-path identifies the toolchain for compiler cache keys.
WORKDIR /opt/hydrojudge
COPY package.json ./
COPY patches/ ./patches/
COPY runtime/ ./runtime/
COPY config/mount.yaml ./mount.yaml
RUN set -eu; \
    export PATH="$HOME/.nix-profile/bin:$PATH"; \
    yarn_global="$(yarn global dir)"; \
    ln -s "$yarn_global/node_modules" /opt/hydrojudge/node_modules; \
    node -e "require('/opt/hydrojudge/node_modules/js-yaml'); require('/opt/hydrojudge/node_modules/ws')"; \
    node patches/hydrojudge-output-limit.cjs "$yarn_global/node_modules/@hydrooj/hydrojudge"; \
    node patches/hydrojudge-reliability.cjs "$yarn_global/node_modules/@hydrooj/hydrojudge"; \
    mkdir -p build-info; \
    readlink -f "$HOME/.nix-profile" > build-info/rootfs-path; \
    node -p "require('/opt/hydrojudge/node_modules/@hydrooj/hydrojudge/package.json').version" > build-info/hydrojudge-version; \
    go-judge -version > build-info/go-judge-version 2>&1 || true; \
    nix-env -q > build-info/nix-profile; \
    ln -s "$HOME/.nix-profile" /opt/judge-rootfs; \
    yarn cache clean >/dev/null 2>&1 || true; \
    rm -rf "$HOME/.hydro/judge.yaml" "$HOME/.pm2" "$HOME/.cache" /data /tmp/install.js /tmp/install.b64 /tmp/nix-install.sh /tmp/conn-test; \
    chmod 0755 runtime/entrypoint.sh; \
    mkdir -p /config /var/cache/hydrojudge /tmp/hydrojudge /run/hydrojudge; \
    chmod 0700 /run/hydrojudge

ENV LANG=C.UTF-8 \
    NODE_ENV=production \
    CONFIG_FILE=/config/judge.yaml \
    PATH=/root/.nix-profile/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    SSL_CERT_FILE=/root/.nix-profile/etc/ssl/certs/ca-bundle.crt \
    NODE_EXTRA_CA_CERTS=/root/.nix-profile/etc/ssl/certs/ca-bundle.crt
USER root
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD ["node", "/opt/hydrojudge/runtime/healthcheck.cjs"]
ENTRYPOINT ["/root/.nix-profile/bin/tini", "-g", "--", "/opt/hydrojudge/runtime/entrypoint.sh"]
CMD ["run"]
