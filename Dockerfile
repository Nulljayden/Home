FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=28417
RUN apk add --no-cache su-exec
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY widgets ./widgets
COPY integrations ./integrations
COPY appsources ./appsources
COPY public ./public
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data && chown -R node:node /data
VOLUME /data
EXPOSE 28417
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/api/session >/dev/null || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
# The launcher runs the app and restarts it in place after an update from Admin → Updates.
CMD ["node", "server/launcher.js"]
