FROM public.ecr.aws/docker/library/node:22-slim
WORKDIR /app
# Herramientas para compilar better-sqlite3 si no hay binario precompilado.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production DATA_DIR=/data
EXPOSE 3000
CMD ["node", "server.js"]
