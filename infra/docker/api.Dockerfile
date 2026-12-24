# apps/api on Node (ADR-0002): the VPS image (L6) and the CI smoke test (B01).
# No build step: Node 24 strips types, and workspace packages stay symlinks so their
# .ts source runs too (V47). `pnpm deploy` would copy them into node_modules, where
# Node refuses to strip types, so the image installs the workspace subset instead.
# Build from the repo root: docker build -f infra/docker/api.Dockerfile .

# node:24-slim, pinned by digest (SEC-45). Dependabot proposes updates.
ARG NODE_IMAGE=node:24-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
# Manifests only, so this layer is cached until dependencies change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY packages/ai/package.json packages/ai/
COPY packages/country-packs/package.json packages/country-packs/
COPY packages/tokens/package.json packages/tokens/
COPY packages/icons/package.json packages/icons/
RUN pnpm install --frozen-lockfile --prod --filter "@kitabo/api..."

FROM ${NODE_IMAGE}
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app ./
COPY packages ./packages
COPY apps/api ./apps/api
ARG GIT_SHA=dev
ENV GIT_SHA=${GIT_SHA} PORT=3000
USER node
EXPOSE 3000
# KITABO_ENV has no default: the container refuses to start without it (SEC-47).
CMD ["node", "apps/api/src/entry/node.ts"]
