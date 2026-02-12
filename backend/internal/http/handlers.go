package httphandlers

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"trains/backend/internal/geocode"
)

type Handler struct {
	resolver       *geocode.Resolver
	allowedOrigins map[string]struct{}
	maxBodyBytes   int64
	maxBatchStops  int
	limiter        *IPRateLimiter
}

type IPRateLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	entries map[string]rateEntry
}

type rateEntry struct {
	count      int
	windowFrom time.Time
}

type geocodeBatchRequest struct {
	Stops []struct {
		Name        string `json:"name"`
		CountryHint string `json:"countryHint"`
	} `json:"stops"`
}

type geocodeResult struct {
	Name   string   `json:"name"`
	Status string   `json:"status"`
	Lat    *float64 `json:"lat,omitempty"`
	Lng    *float64 `json:"lng,omitempty"`
	Label  string   `json:"label,omitempty"`
	Source string   `json:"source"`
	Error  string   `json:"error,omitempty"`
}

type geocodeBatchResponse struct {
	Results []geocodeResult `json:"results"`
}

func NewHandler(
	resolver *geocode.Resolver,
	allowedOrigins []string,
	maxBodyBytes int64,
	maxBatchStops int,
	rateLimit int,
	rateWindow time.Duration,
) *Handler {
	originMap := map[string]struct{}{}
	for _, origin := range allowedOrigins {
		normalized := strings.TrimSpace(origin)
		if normalized == "" {
			continue
		}
		originMap[normalized] = struct{}{}
	}

	if maxBodyBytes <= 0 {
		maxBodyBytes = 1 << 20
	}
	if maxBatchStops <= 0 {
		maxBatchStops = 200
	}

	return &Handler{
		resolver:       resolver,
		allowedOrigins: originMap,
		maxBodyBytes:   maxBodyBytes,
		maxBatchStops:  maxBatchStops,
		limiter:        NewIPRateLimiter(rateLimit, rateWindow),
	}
}

func NewIPRateLimiter(limit int, window time.Duration) *IPRateLimiter {
	if limit <= 0 {
		limit = 60
	}
	if window <= 0 {
		window = time.Hour
	}

	return &IPRateLimiter{
		limit:   limit,
		window:  window,
		entries: make(map[string]rateEntry),
	}
}

func (l *IPRateLimiter) Allow(ip string) bool {
	if ip == "" {
		ip = "unknown"
	}

	now := time.Now().UTC()

	l.mu.Lock()
	defer l.mu.Unlock()

	entry, ok := l.entries[ip]
	if !ok || now.Sub(entry.windowFrom) >= l.window {
		l.entries[ip] = rateEntry{count: 1, windowFrom: now}
		return true
	}

	if entry.count >= l.limit {
		return false
	}

	entry.count++
	l.entries[ip] = entry
	return true
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("/healthz", h.withMiddleware(h.handleHealthz))
	mux.HandleFunc("/v1/geocode/batch", h.withMiddleware(h.handleGeocodeBatch))
}

func (h *Handler) withMiddleware(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if ok := h.applyCORS(w, r); !ok {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin is not allowed"})
			return
		}

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}

		if r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/v1/") {
			if !h.limiter.Allow(clientIP(r)) {
				writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "rate limit exceeded"})
				return
			}
		}

		next(w, r)
	}
}

func (h *Handler) handleHealthz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Handler) handleGeocodeBatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, h.maxBodyBytes)
	defer r.Body.Close()

	var request geocodeBatchRequest
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("invalid request body: %v", err)})
		return
	}

	if len(request.Stops) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "stops must contain at least one item"})
		return
	}
	if len(request.Stops) > h.maxBatchStops {
		writeJSON(
			w,
			http.StatusBadRequest,
			map[string]string{"error": fmt.Sprintf("stops must not exceed %d items", h.maxBatchStops)},
		)
		return
	}

	results := make([]geocodeResult, 0, len(request.Stops))
	resultCache := map[string]geocodeResult{}

	for _, stop := range request.Stops {
		name := strings.TrimSpace(stop.Name)
		countryHint := strings.ToUpper(strings.TrimSpace(stop.CountryHint))
		if countryHint == "" {
			countryHint = "NL"
		}

		if name == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "stop name is required"})
			return
		}
		if len(name) > 120 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "stop name exceeds 120 characters"})
			return
		}
		if len(countryHint) > 8 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "countryHint exceeds 8 characters"})
			return
		}

		cacheKey := strings.ToLower(name + "|" + countryHint)
		if cached, ok := resultCache[cacheKey]; ok {
			results = append(results, cached)
			continue
		}

		resolved := h.resolver.Resolve(r.Context(), name, countryHint)
		if resolved.Error == geocode.ErrDailyLimitReached.Error() {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "daily geocode quota exhausted"})
			return
		}

		result := geocodeResult{
			Name:   name,
			Status: resolved.Status,
			Label:  resolved.Label,
			Source: resolved.Source,
			Error:  resolved.Error,
		}

		if resolved.Status == "resolved" {
			lat := resolved.Lat
			lng := resolved.Lng
			result.Lat = &lat
			result.Lng = &lng
		}

		resultCache[cacheKey] = result
		results = append(results, result)
	}

	writeJSON(w, http.StatusOK, geocodeBatchResponse{Results: results})
}

func (h *Handler) applyCORS(w http.ResponseWriter, r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}

	if len(h.allowedOrigins) > 0 {
		if _, ok := h.allowedOrigins[origin]; !ok {
			return false
		}
	}

	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Vary", "Origin")
	w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	w.Header().Set("Access-Control-Max-Age", "600")
	return true
}

func clientIP(r *http.Request) string {
	forwarded := strings.TrimSpace(r.Header.Get("X-Forwarded-For"))
	if forwarded != "" {
		parts := strings.Split(forwarded, ",")
		if len(parts) > 0 {
			return strings.TrimSpace(parts[0])
		}
	}

	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}

	return r.RemoteAddr
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
