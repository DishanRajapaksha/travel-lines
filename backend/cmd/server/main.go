package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"trains/backend/internal/geocode"
	httphandlers "trains/backend/internal/http"
	"trains/backend/internal/store"
)

type config struct {
	Port                 string
	OpenCageAPIKey       string
	DBPath               string
	AllowedOrigins       []string
	MaxDailyRequests     int
	IPRateLimit          int
	IPRateWindow         time.Duration
	MaxRequestBodyBytes  int64
	MaxBatchStops        int
	GeocodeThrottleDelay time.Duration
}

func main() {
	cfg := loadConfig()

	if err := os.MkdirAll(filepath.Dir(cfg.DBPath), 0o755); err != nil {
		log.Fatalf("create db directory: %v", err)
	}

	cacheStore, err := store.NewSQLiteStore(cfg.DBPath)
	if err != nil {
		log.Fatalf("initialize sqlite cache: %v", err)
	}
	defer cacheStore.Close()

	resolver := geocode.NewResolver(
		cacheStore,
		geocode.NewOpenCageClient(cfg.OpenCageAPIKey),
		cfg.MaxDailyRequests,
		cfg.GeocodeThrottleDelay,
	)

	handler := httphandlers.NewHandler(
		resolver,
		cfg.AllowedOrigins,
		cfg.MaxRequestBodyBytes,
		cfg.MaxBatchStops,
		cfg.IPRateLimit,
		cfg.IPRateWindow,
	)

	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)

	server := &http.Server{
		Addr:         ":" + cfg.Port,
		Handler:      mux,
		ReadTimeout:  20 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	if strings.TrimSpace(cfg.OpenCageAPIKey) == "" {
		log.Println("warning: OPENCAGE_API_KEY is not configured; auto-resolve requests will fail")
	}

	go func() {
		log.Printf("backend listening on :%s", cfg.Port)
		if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server failed: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := server.Shutdown(ctx); err != nil {
		log.Printf("shutdown error: %v", err)
	}
}

func loadConfig() config {
	return config{
		Port:                 getEnv("PORT", "8080"),
		OpenCageAPIKey:       strings.TrimSpace(os.Getenv("OPENCAGE_API_KEY")),
		DBPath:               getEnv("GEOCODE_DB_PATH", "./data/geocode-cache.sqlite"),
		AllowedOrigins:       splitCSV(getEnv("ALLOWED_ORIGINS", "http://localhost:5173")),
		MaxDailyRequests:     getEnvInt("MAX_DAILY_OPENCAGE_REQUESTS", 2200),
		IPRateLimit:          getEnvInt("IP_RATE_LIMIT", 60),
		IPRateWindow:         time.Duration(getEnvInt("IP_RATE_WINDOW_SECONDS", 3600)) * time.Second,
		MaxRequestBodyBytes:  int64(getEnvInt("MAX_REQUEST_BODY_BYTES", 1048576)),
		MaxBatchStops:        getEnvInt("MAX_BATCH_STOPS", 200),
		GeocodeThrottleDelay: time.Duration(getEnvInt("GEOCODE_THROTTLE_MS", 1200)) * time.Millisecond,
	}
}

func getEnv(key, fallback string) string {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback
	}
	return value
}

func getEnvInt(key string, fallback int) int {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback
	}

	parsed, err := strconv.Atoi(value)
	if err != nil {
		log.Printf("invalid integer for %s (%q), using %d", key, value, fallback)
		return fallback
	}

	return parsed
}

func splitCSV(value string) []string {
	if strings.TrimSpace(value) == "" {
		return nil
	}

	parts := strings.Split(value, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		normalized := strings.TrimSpace(part)
		if normalized == "" {
			continue
		}
		out = append(out, normalized)
	}

	return out
}
