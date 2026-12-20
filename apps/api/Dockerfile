# Build context is the repository root (see docker-compose.yml).
FROM node:22-slim
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
RUN pnpm install --filter @courtpulse/api... --frozen-lockfile=false
COPY apps/api apps/api
WORKDIR /repo/apps/api
ENV NODE_ENV=production
EXPOSE 4000
# Run migrations, load the sample data once, then serve.
CMD ["sh", "-c", "pnpm migrate && pnpm seed && pnpm start"]
