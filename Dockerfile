# syntax=docker/dockerfile:1

# ---- build stage ----
FROM node:20-slim AS build
WORKDIR /app

# Install dependencies first for better layer caching.
COPY package.json package-lock.json* ./
RUN npm ci

# Compile TypeScript.
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- runtime stage ----
FROM node:20-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production

# Copy only what's needed to run.
COPY package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY README.md LICENSE ./

# Credentials are provided at runtime via environment variables.
#   YANDEX_FOLDER_ID, YANDEX_API_KEY (or YANDEX_IAM_TOKEN)
ENTRYPOINT ["node", "build/index.js"]
