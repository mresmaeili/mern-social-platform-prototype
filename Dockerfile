# Use Node 18 (matches your package.json engine)
FROM node:18-alpine

# Set working directory inside the container
WORKDIR /app

# Copy package files and install dependencies
COPY package*.json ./
RUN npm install

# Copy the rest of the app source code
COPY . .

# Expose the API port
EXPOSE 3000

# Default command (can be overridden)
CMD ["node", "server.js"]