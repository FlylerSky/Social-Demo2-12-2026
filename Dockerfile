# Twelve - Dockerfile cho production (Northflank / Render / v.v.)
FROM node:22-bookworm-slim

# Cài các dependency native cần thiết cho better-sqlite3 và sharp
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
        make \
            g++ \
                && rm -rf /var/lib/apt/lists/*

                WORKDIR /app

                # Copy file package trước để tận dụng Docker layer cache
                COPY package.json package-lock.json* .npmrc* ./

                # Cài production dependencies
                RUN npm install --omit=dev

                # Copy toàn bộ source
                COPY . .

                # Tạo thư mục data (sẽ mount volume vào đây)
                RUN mkdir -p /app/data

                # Biến môi trường mặc định
                ENV NODE_ENV=production \
                    PORT=3000 \
                        HOST=0.0.0.0 \
                            DATA_DIR=/app/data \
                                TRUST_PROXY=1 \
                                    COOKIE_SECURE=1

                                    EXPOSE 3000

                                    # Healthcheck đơn giản (tùy chọn)
                                    HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
                                      CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

                                      CMD ["node", "server/index.js"]