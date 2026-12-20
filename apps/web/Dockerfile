# syntax=docker/dockerfile:1.7
# Build context: repository root  (docker build -f apps/web/Dockerfile -t courtpulse-demo .)
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
RUN pnpm install --filter @courtpulse/web --frozen-lockfile
COPY apps/web apps/web
RUN pnpm --filter @courtpulse/web build

# The demo is static files: one self-contained index.html plus icons and the PWA manifest.
FROM nginx:1.27-alpine
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
