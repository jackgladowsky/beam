FROM node:20-slim
WORKDIR /app
COPY signaling-server/package*.json ./
RUN npm install --production
COPY signaling-server/server.js .
EXPOSE 8080
CMD ["node", "server.js"]
