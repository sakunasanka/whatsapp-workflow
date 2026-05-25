FROM ghcr.io/puppeteer/puppeteer:latest

USER root
WORKDIR /app

# Patch critical OS vulnerabilities
RUN apt-get update && apt-get install -y --no-install-recommends --only-upgrade libgnutls30 \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Copy package files and install dependencies
COPY package*.json ./
RUN npm install

# Copy the rest of the application
COPY . .

# Expose port (Choreo will map this using the PORT environment variable)
EXPOSE 3001

# Run as a non-root user (Choreo requires UID between 10000 and 20000)
RUN groupadd -g 10001 choreo \
    && useradd -u 10001 -g choreo -m choreo \
    && chown -R choreo:choreo /app
USER 10001

CMD ["npm", "start"]