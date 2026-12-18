FROM node:20-alpine

WORKDIR /app
COPY server/package.json ./server/package.json
COPY server/server.js ./server/server.js
COPY server/adduser.js ./server/adduser.js
COPY client/ ./client/

ENV PORT=8099 \
    HOST=0.0.0.0 \
    DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 8099

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:8099/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

WORKDIR /app/server
CMD ["node", "server.js"]
