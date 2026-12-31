FROM node:22-alpine

WORKDIR /app

# Copy dependency files first
COPY package*.json ./

# Install production dependencies
RUN npm ci --omit=dev

# Copy the API source code
COPY . .

# API port
EXPOSE 4000

# Start Fastify
CMD ["node", "server.js"]