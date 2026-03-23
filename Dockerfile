FROM oven/bun:1.3.11-alpine AS builder
WORKDIR /app

COPY package.json bun.lock* tsconfig.json ./
RUN bun install

COPY src ./src
RUN bun build src/index.ts --outdir ./dist --target bun

FROM oven/bun:1.3.11-alpine
WORKDIR /app

RUN addgroup -g 1001 -S app && adduser -S -D -H -u 1001 -G app app && apk add --no-cache wget

ENV PORT=3002

COPY --from=builder --chown=1001:1001 /app/dist ./dist

USER 1001:1001

EXPOSE 3002

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1

CMD ["bun", "run", "dist/index.js"]