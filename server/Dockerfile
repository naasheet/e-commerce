# Build from the repo root: docker build -f server/Dockerfile .
# The lockfile is the workspace's, so the root package files come along.
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
RUN npm ci --omit=dev --workspace server --include-workspace-root=false

FROM node:20-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node server/package.json server/
COPY --chown=node:node server/src server/src
USER node
WORKDIR /app/server
EXPOSE 4000
CMD ["node", "src/index.js"]
