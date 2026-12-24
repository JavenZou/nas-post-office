# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    POSTOFFICE_DATA_DIR=/app/data \
    POSTOFFICE_SHARED_ROOT=/shared \
    TZ=Asia/Shanghai
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY src ./src
COPY public ./public

# 数据库放在应用目录；文件写入挂载到 /shared 的授权共享目录。
# 容器默认以 root 运行以兼容 NAS 共享目录的挂载权限；如需降权，可在 compose 中设置 user。
RUN mkdir -p /app/data /shared

EXPOSE 8080
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "src/main.js"]
