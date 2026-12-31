# Build from the repository root: docker build -f infrastructure/docker/api.Dockerfile .
FROM node:22-slim AS build
RUN npm install -g pnpm@10.28.0
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .pnpmfile.cjs ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline
RUN pnpm build:packages && pnpm --filter @omniai/api build
RUN pnpm --filter @omniai/api deploy --prod --legacy /out

# Speech to text on this server. A stage of its own, so that it is only fetched again when the list of files changes.
FROM node:22-slim AS speech
COPY scripts/fetch-speech.mjs /fetch-speech.mjs
RUN node /fetch-speech.mjs /speech

FROM node:22-slim
ENV NODE_ENV=production SPEECH_DIR=/app/speech
WORKDIR /app
COPY --from=speech --chown=node:node /speech ./speech
COPY --from=build --chown=node:node /out ./
USER node
CMD ["node", "dist/main.js"]
