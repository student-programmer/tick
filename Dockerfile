FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY src ./src
COPY public ./public
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
COPY server.mjs ./
COPY --from=build /app/public ./public
ENV HOST=0.0.0.0 DB_PATH=/data/week.sqlite
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
CMD ["node", "--experimental-sqlite", "server.mjs"]
