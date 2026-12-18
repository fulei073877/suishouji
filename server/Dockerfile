FROM node:20-alpine

WORKDIR /app
COPY server/package.json ./server/package.json
COPY server/server.js ./server/server.js
COPY server/adduser.js ./server/adduser.js
COPY client/ ./client/

ENV PORT=8099 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    INSTANCE_FILE=/data/instance.json

VOLUME ["/data"]
EXPOSE 8099

WORKDIR /app/server
CMD ["node", "server.js"]
