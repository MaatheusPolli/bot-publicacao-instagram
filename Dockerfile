FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
COPY src ./src

RUN mkdir -p /app/data && chown -R node:node /app
USER node

ENV PORT=3000 HOST=0.0.0.0 DATA_FILE=/app/data/state.json MEDIA_DIRECTORY=/app/data/media TOKEN_FILE=/app/data/token.json
EXPOSE 3000
CMD ["node", "src/server.mjs"]
