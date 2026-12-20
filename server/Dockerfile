FROM node:20-alpine

WORKDIR /app
COPY server/package.json ./server/package.json
COPY server/server.js ./server/server.js
COPY server/adduser.js ./server/adduser.js
COPY client/ ./client/

# 常驻内存优化：新生代半空间从默认 16MB×2 压到 2MB×2，老生代封顶 96MB。
# 想再省：compose 里把 NODE_OPTIONS 改成 "--max-semi-space-size=1 --max-old-space-size=64"
ENV PORT=8099 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    NODE_OPTIONS="--max-semi-space-size=2 --max-old-space-size=96"

VOLUME ["/data"]
EXPOSE 8099

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:8099/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

WORKDIR /app/server
CMD ["node", "server.js"]
