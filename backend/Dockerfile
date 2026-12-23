FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# engineType "client": no query engine binary is needed, only the generated JS client.
RUN PRISMA_SCHEMA_ENGINE_BINARY=/bin/true PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1 npx prisma generate --schema prisma/schema \
 && npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/prisma/generated ./prisma/generated
COPY --from=build /app/dist ./dist
# Used by dist/start-hosted.js only (docs/deploy/render.md).
COPY db/migrations ./db/migrations
COPY db/certs ./db/certs
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
