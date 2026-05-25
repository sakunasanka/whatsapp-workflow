FROM node:20-slim

USER root
WORKDIR /app

# Install Chromium and its dependencies (instead of relying on puppeteer's bundled Chrome)
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       chromium \
       fonts-liberation \
       libappindicator3-1 \
       libasound2 \
       libatk-bridge2.0-0 \
       libatk1.0-0 \
       libcups2 \
       libdbus-1-3 \
       libgdk-pixbuf2.0-0 \
       libnspr4 \
       libnss3 \
       libx11-xcb1 \
       libxcomposite1 \
       libxdamage1 \
       libxrandr2 \
       xdg-utils \
    && apt-get install -y --no-install-recommends --only-upgrade libgnutls30 \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Tell Puppeteer to skip downloading Chrome and use the installed Chromium
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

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
    && chown -R choreo:choreo /app /tmp
USER 10001

CMD ["npm", "start"]