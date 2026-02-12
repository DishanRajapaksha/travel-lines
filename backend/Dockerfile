FROM golang:1.22-alpine AS build
WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 go build -o /out/server ./cmd/server

FROM alpine:3.20
WORKDIR /app

RUN addgroup -S app && adduser -S app -G app
COPY --from=build /out/server /app/server
RUN mkdir -p /data && chown -R app:app /data /app

USER app

ENV PORT=8080
ENV GEOCODE_DB_PATH=/data/geocode-cache.sqlite

EXPOSE 8080
CMD ["/app/server"]
