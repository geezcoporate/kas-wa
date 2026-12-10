FROM node:22-alpine AS base
WORKDIR /app

# Build tools untuk native addon better-sqlite3
RUN apk add --no-cache python3 make g++ tzdata
ENV TZ=Asia/Jakarta

COPY package*.json ./
RUN npm install

COPY . .
RUN npm run build

# Folder persisten untuk SQLite & sesi Baileys
RUN mkdir -p /app/data /app/auth_session

ENV NODE_ENV=production
ENV PORT=3000
ENV WHATSAPP_AUTO_CONNECT=true

EXPOSE 3000

CMD ["npx", "tsx", "server.ts"]
