# Stage 1: Build Embedded Web Client (TypeScript + React)
FROM node:22-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json ./
RUN npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Stage 2: Build Single Static Go Binary
FROM golang:1.24-alpine AS go-builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . ./
COPY --from=web-builder /src/web/dist ./web/dist
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/devbunker ./cmd/devbunker

# Stage 3: Minimal Hardened Runtime
FROM alpine:3.21
RUN apk add --no-cache ca-certificates git
WORKDIR /var/lib/devbunker
COPY --from=go-builder /out/devbunker /usr/local/bin/devbunker
EXPOSE 8080 2222
ENTRYPOINT ["devbunker"]
CMD ["serve"]
