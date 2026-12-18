# Multi-stage Dockerfile for Google Cloud Run (@mycondos/api)
FROM node:22-alpine AS builder
WORKDIR /app

# Copy workspace manifests
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/

# Install dependencies for shared & api workspaces
RUN npm install --workspace=@mycondos/shared --workspace=@mycondos/api

# Copy source files and build
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build:shared && npm run build:api

# Production runtime image
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/
COPY --from=builder /app/apps/api/dist ./apps/api/dist

EXPOSE 8080
CMD ["node", "apps/api/dist/server.js"]
