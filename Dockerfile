# Official multi-architecture images. Ubuntu 26.10 is supported until July 2027.
FROM node:22-trixie-slim@sha256:2117f713a417f3aff682ac8f5bc2ebbdf1beed51f36e67ab1e0fd3866b6d2d8f AS node-runtime
FROM ubuntu:26.10@sha256:262df65c0ec6bf8d9dcc87454f4330a05fae4b97825f45854af3b136666584c2 AS base
# Apply supported Ubuntu fixes to packages already present in the pinned base.
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*
FROM base AS pillow-build
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates patch g++ python3-dev python3-pip python3-wheel zlib1g-dev libfreetype-dev \
    && rm -rf /var/lib/apt/lists/*
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_CACHE_DIR=1
COPY docker/pillow-build.txt docker/pillow-source.txt /tmp/
RUN python3 -m pip install --no-deps --only-binary=:all: --require-hashes \
    --target=/tmp/build-deps -r /tmp/pillow-build.txt
ENV PYTHONPATH=/tmp/build-deps
RUN python3 -m pip download --no-build-isolation --no-deps --no-binary=:all: \
    --require-hashes --dest=/tmp/src -r /tmp/pillow-source.txt \
    && MAX_CONCURRENCY=2 python3 -m pip install --no-index --no-build-isolation \
      --no-deps --no-compile --target=/opt/pillow \
      -C freetype=enable -C zlib=enable -C jpeg=disable -C tiff=disable \
      -C raqm=disable -C lcms=disable -C webp=disable -C jpeg2000=disable \
      -C imagequant=disable -C xcb=disable -C avif=disable /tmp/src/pillow-*.tar.gz

# Assemble only the changed model files in a separate build directory.
# Reject drift in either inputs or compiled source; no patch tool in the runtime.
WORKDIR /model-src
COPY server.ts ./server.ts
COPY server/editor/transcribe.ts ./server/editor/transcribe.ts
COPY server/imageGeneration.ts ./server/imageGeneration.ts
COPY src/components/HistoryContent.tsx ./src/components/HistoryContent.tsx
COPY src/components/ImageChecks.tsx ./src/components/ImageChecks.tsx
COPY src/components/WorkboardContent.tsx ./src/components/WorkboardContent.tsx
COPY src/imageQuality.ts ./src/imageQuality.ts
COPY src/productionContinuity.ts ./src/productionContinuity.ts
COPY src/workflow/PromptComparison.tsx ./src/workflow/PromptComparison.tsx
COPY model-upgrade/ /tmp/model-upgrade/
RUN sha256sum -c /tmp/model-upgrade/before.sha256 \
    && patch --batch --binary --forward -p1 --fuzz=0 < /tmp/model-upgrade/source.patch \
    && sha256sum -c /tmp/model-upgrade/after.sha256

FROM base AS caption-runtime
COPY --from=node-runtime /usr/local/ /usr/local/
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ffmpeg fontconfig fonts-noto-cjk python3 libfreetype6 zlib1g tzdata \
    libstdc++6 libatomic1 ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 node \
    && useradd --uid 10001 --gid node --create-home --shell /usr/sbin/nologin node
# Runtime uses an existing unprivileged service user and no account management.
# The login program depends on login.defs. This image has no shell login.
# Keep all other installed packages. Never override APT's essential package checks.
RUN set -eu; export LC_ALL=C DEBIAN_FRONTEND=noninteractive; \
    apt-get -s purge login passwd login.defs > /tmp/account-tools.plan; \
    grep -E '^(Remv|Purg) ' /tmp/account-tools.plan; \
    awk '/^(Remv|Purg) / && $2 != "passwd" && $2 != "login.defs" && $2 != "login" { exit 1 }' /tmp/account-tools.plan; \
    apt-get -y purge login passwd login.defs; \
    rm /tmp/account-tools.plan; \
    test "$(id -u node)" = 10001 && test "$(id -g node)" = 10001 && test -d /home/node
# Ubuntu's default site directory works even with a sanitized subprocess environment.
COPY --from=pillow-build /opt/pillow/ /usr/local/lib/python3.14/dist-packages/

FROM caption-runtime
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
COPY --from=pillow-build /model-src/ ./
RUN mkdir -p /usr/local/share/fonts/orihani && cp src/KyoboHandwriting2024psw.ttf /usr/local/share/fonts/orihani/ && fc-cache -f && fc-match "Kyobo Handwriting 2024"
RUN npm run build

USER node
EXPOSE 3000

CMD ["npm", "start"]
