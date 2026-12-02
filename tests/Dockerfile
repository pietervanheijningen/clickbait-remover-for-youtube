# Playwright image ships Chromium + Firefox + all system deps.
# Keep the tag in sync with @playwright/test in package.json.
FROM mcr.microsoft.com/playwright:v1.65.2-noble

WORKDIR /tests
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

ENV CI=1 HOME=/tmp
ENTRYPOINT ["npx", "playwright", "test"]
