FROM oven/bun:1.4.4 AS bun

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium libvulkan1 mesa-vulkan-drivers \
 && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app
RUN bun add --exact puppeteer-core@25.10.0
COPY dist/browser/ ./dist/
COPY server.ts .
EXPOSE 8080
CMD ["bun", "server.ts"]
