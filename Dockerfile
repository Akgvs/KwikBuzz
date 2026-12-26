FROM node:22-alpine

WORKDIR /app

# Copy workspace manifests + lockfile first for deterministic cached installs
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

RUN npm ci

# Copy application source
COPY backend ./backend
COPY frontend ./frontend

# Build React PWA (embeds VITE_CLERK_PUBLISHABLE_KEY at build time when provided)
ARG VITE_CLERK_PUBLISHABLE_KEY=""
ENV VITE_CLERK_PUBLISHABLE_KEY=$VITE_CLERK_PUBLISHABLE_KEY
RUN npm run build

ENV NODE_ENV=production \
    LANGSMITH_ENDPOINT=https://aws.api.smith.langchain.com \
    LANGSMITH_AGENT_ID=kwikbuzz \
    LANGSMITH_AGENT_ENVIRONMENT=development \
    LANGSMITH_TRACING_BACKGROUND=true \
    LANGCHAIN_CALLBACKS_BACKGROUND=true

EXPOSE 4000 4001 4002

# Run Node directly as PID 1 so SIGTERM triggers graceful shutdown & LangSmith flush
CMD ["node", "backend/server.js"]
