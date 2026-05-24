FROM ghcr.io/puppeteer/puppeteer:latest

USER root
WORKDIR /app

# Copy package files and install dependencies
COPY package*.json ./
RUN npm install

# Copy the rest of the application
COPY . .

# Expose port (Choreo will map this using the PORT environment variable)
EXPOSE 3001

# Run as a non-root user (important for Puppeteer and Choreo security policies)
# The ghcr.io/puppeteer/puppeteer image provides 'pptruser'
USER pptruser

CMD ["npm", "start"]