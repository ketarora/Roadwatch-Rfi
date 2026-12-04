# --- build stage: dev dependencies, the Vite bundle, then prune -------------
FROM node:22-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

# --- runtime stage: production dependencies + web/dist only ----------------
FROM node:22-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/app/data/roadwatch.db \
    DEMO_MODE=1

WORKDIR /app

COPY --from=build /app /app

# The database directory must be writable by the unprivileged user, and it is
# the only path the container writes to (mount it as a volume).
RUN mkdir -p /app/data && chown -R node:node /app/data

USER node

EXPOSE 3000

# Readiness, not liveness: this runs a real query against SQLite.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/ready').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
