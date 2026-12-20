FROM node:20-alpine

WORKDIR /app
COPY server/package.json ./server/package.json
COPY server/server.js ./server/server.js
COPY server/adduser.js ./server/adduser.js
COPY client/ ./client/

# 常驻内存优化（实测 8MB 数据集下比 Node 默认省约 22%）：
#   新生代半空间从默认 16MB×2 压到 1MB×2（省约 30MB）；老生代封顶 128MB 防止长时间运行堆膨胀。
#   真的需要更大堆（笔记里有大量图片）就改 --max-old-space-size，别动半空间。
ENV PORT=8099 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    NODE_OPTIONS="--max-semi-space-size=1 --max-old-space-size=128" \
    UV_THREADPOOL_SIZE=2

VOLUME ["/data"]
EXPOSE 8099

# 体检优先用 busybox wget（不额外起 Node 进程）：老版用 node -e 每 30 秒探活，
# 那个临时进程要 30~40MB，docker stats 采样撞上就显得「内存 100 多兆」。
# 万一环境里没有 wget，才回退到 node 探测。
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -T 3 -O /dev/null http://127.0.0.1:8099/api/health || node -e "fetch('http://127.0.0.1:8099/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

WORKDIR /app/server
CMD ["node", "server.js"]
