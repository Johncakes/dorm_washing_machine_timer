# Production image: builds the app, then runs only the standalone server.
FROM node:24-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY . .
# Link previews need the public address at build time (see app/layout.tsx).
ARG LAUNDRY_PUBLIC_URL=""
ENV LAUNDRY_PUBLIC_URL=$LAUNDRY_PUBLIC_URL
# Umami Cloud usage stats; empty leaves the tracker out (see components/Analytics.tsx).
ARG UMAMI_WEBSITE_ID=""
ENV UMAMI_WEBSITE_ID=$UMAMI_WEBSITE_ID
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    # Docker sets HOSTNAME to the container ID; the server must listen on all interfaces.
    HOSTNAME=0.0.0.0 \
    LAUNDRY_DB_PATH=/data/laundry.db

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# The usage log lives in a volume mounted here; a new volume takes this owner.
RUN mkdir /data && chown node:node /data

USER node
EXPOSE 3000
CMD ["node", "server.js"]
