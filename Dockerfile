# Build stage 1: Angular
FROM node:26-alpine AS frontend-builder
WORKDIR /app
COPY frontend/package*.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

# Build stage 2: Go
FROM golang:1.27.5-alpine AS go-builder
WORKDIR /app
# Install dependencies
RUN apk add --no-cache gcc musl-dev
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# Copy frontend build to embed
COPY --from=frontend-builder /app/dist ./frontend/dist
# Build the binary
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o gostream main.go

# Runtime stage
FROM alpine:3.25
# ffmpeg for normalisation, ca-certificates for S3 HTTPS, gosu for the entrypoint user drop
# Pick up security fixes published since the base image was built.
RUN apk upgrade --no-cache && apk add --no-cache ffmpeg ca-certificates gosu tzdata wget
WORKDIR /app
COPY --from=go-builder /app/gostream .
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
	&& addgroup -g 1000 gostream \
	&& adduser -D -u 1000 -G gostream -s /bin/sh gostream \
	&& mkdir -p /home/gostream/.config/gostream /home/gostream/.local/share/gostream \
	&& chown -R gostream:gostream /home/gostream /app/gostream

ENV HOME=/home/gostream

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
	CMD wget -q -O /dev/null http://127.0.0.1:8080/api/status || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["./gostream"]
