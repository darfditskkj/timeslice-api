
FROM node:22-bookworm-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

# Dependências do sistema
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       python3 \
       python3-venv \
       ffmpeg \
       ca-certificates \
    && python3 -m venv /opt/yt-dlp-venv \
    && /opt/yt-dlp-venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/yt-dlp-venv/bin/pip install --no-cache-dir \
       "yt-dlp[default,curl-cffi]" \
       yt-dlp-ejs \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/yt-dlp-venv/bin:$PATH"

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

RUN mkdir -p /app/data/downloads

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
