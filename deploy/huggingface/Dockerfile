# Hugging Face Space (Docker) for Ma'ak — free, no card.
# Paste this file into a new Docker Space. It pulls the app from GitHub.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ARG CACHE_BUST=1
RUN git clone --depth 1 https://github.com/mariamelbadrii/maak.git . && npm ci --omit=dev && chown -R 1000:1000 /app
USER 1000
ENV PORT=7860 TZ=Africa/Cairo NODE_ENV=production
EXPOSE 7860
CMD ["node", "server.js"]
