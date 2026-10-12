FROM node:20-slim

USER root
WORKDIR /app

# Install system Chromium (properly compiled for the container's architecture)
# and its runtime dependencies
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       chromium \
       fonts-liberation \
       libasound2 \
       libatk-bridge2.0-0 \
       libatk1.0-0 \
       libcups2 \
       libdbus-1-3 \
       libdrm2 \
       libgbm1 \
       libgtk-3-0 \
       libnspr4 \
       libnss3 \
       libx11-xcb1 \
       libxcomposite1 \
       libxdamage1 \
       libxrandr2 \
       xdg-utils \
    && apt-get install -y --no-install-recommends --only-upgrade libgnutls30 \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Tell Puppeteer to skip downloading Chrome (we use system Chromium)
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

# Disable Chromium crash reporting entirely (fixes crashpad handler error)
ENV CHROME_CRASHPAD_HANDLER_TRAMPOLINE_DISABLE=1
ENV BREAKPAD_DUMP_LOCATION=/tmp/chromium-crashes

# Create crashpad directory so it doesn't fail if crash reporter still fires
RUN mkdir -p /tmp/chromium-crashes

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