FROM oven/bun:1.4.5-alpine

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY database ./database
COPY tests ./tests

RUN bun run build

ENV BEPOW_PORT=3100
EXPOSE 3100

USER bun

CMD ["bun", "src/server/index.js"]
