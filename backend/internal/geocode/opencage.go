package geocode

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"trains/backend/internal/store"
)

var ErrDailyLimitReached = errors.New("daily OpenCage request limit reached")

type OpenCageClient struct {
	apiKey     string
	httpClient *http.Client
}

type ResolveResult struct {
	Status string
	Name   string
	Lat    float64
	Lng    float64
	Label  string
	Source string
	Error  string
}

type resolveJob struct {
	ctx         context.Context
	name        string
	countryHint string
	resultCh    chan ResolveResult
}

type Resolver struct {
	store       *store.SQLiteStore
	client      *OpenCageClient
	maxDaily    int
	throttle    time.Duration
	queue       chan resolveJob
	countryCode string
}

func NewOpenCageClient(apiKey string) *OpenCageClient {
	return &OpenCageClient{
		apiKey: strings.TrimSpace(apiKey),
		httpClient: &http.Client{
			Timeout: 15 * time.Second,
		},
	}
}

func NewResolver(s *store.SQLiteStore, client *OpenCageClient, maxDaily int, throttle time.Duration) *Resolver {
	if throttle <= 0 {
		throttle = 1200 * time.Millisecond
	}

	resolver := &Resolver{
		store:    s,
		client:   client,
		maxDaily: maxDaily,
		throttle: throttle,
		queue:    make(chan resolveJob, 256),
	}

	go resolver.runQueue()
	return resolver
}

func (r *Resolver) Resolve(ctx context.Context, name, countryHint string) ResolveResult {
	name = strings.TrimSpace(name)
	countryHint = strings.TrimSpace(countryHint)
	if countryHint == "" {
		countryHint = "NL"
	}

	if name == "" {
		return ResolveResult{Status: "error", Name: name, Source: "opencage", Error: "stop name is required"}
	}

	cached, err := r.store.GetCache(ctx, name, countryHint)
	if err != nil {
		return ResolveResult{Status: "error", Name: name, Source: "cache", Error: err.Error()}
	}
	if cached != nil {
		return ResolveResult{
			Status: "resolved",
			Name:   cached.StopName,
			Lat:    cached.Lat,
			Lng:    cached.Lng,
			Label:  cached.Label,
			Source: "cache",
		}
	}

	job := resolveJob{
		ctx:         ctx,
		name:        name,
		countryHint: countryHint,
		resultCh:    make(chan ResolveResult, 1),
	}

	select {
	case r.queue <- job:
	case <-ctx.Done():
		return ResolveResult{Status: "error", Name: name, Source: "opencage", Error: ctx.Err().Error()}
	}

	select {
	case result := <-job.resultCh:
		return result
	case <-ctx.Done():
		return ResolveResult{Status: "error", Name: name, Source: "opencage", Error: ctx.Err().Error()}
	}
}

func (r *Resolver) runQueue() {
	for job := range r.queue {
		job.resultCh <- r.resolveRemote(job.ctx, job.name, job.countryHint)
	}
}

func (r *Resolver) resolveRemote(ctx context.Context, name, countryHint string) ResolveResult {
	cached, err := r.store.GetCache(ctx, name, countryHint)
	if err != nil {
		return ResolveResult{Status: "error", Name: name, Source: "cache", Error: err.Error()}
	}
	if cached != nil {
		return ResolveResult{
			Status: "resolved",
			Name:   cached.StopName,
			Lat:    cached.Lat,
			Lng:    cached.Lng,
			Label:  cached.Label,
			Source: "cache",
		}
	}

	allowed, _, err := r.store.IncrementDailyUsage(ctx, time.Now(), r.maxDaily)
	if err != nil {
		return ResolveResult{Status: "error", Name: name, Source: "opencage", Error: err.Error()}
	}
	if !allowed {
		return ResolveResult{Status: "error", Name: name, Source: "opencage", Error: ErrDailyLimitReached.Error()}
	}

	lat, lng, label, found, err := r.client.Geocode(ctx, name, countryHint)
	time.Sleep(r.throttle)
	if err != nil {
		return ResolveResult{Status: "error", Name: name, Source: "opencage", Error: err.Error()}
	}
	if !found {
		return ResolveResult{Status: "not_found", Name: name, Source: "opencage"}
	}

	entry := store.CacheEntry{
		StopName:    name,
		CountryHint: countryHint,
		Lat:         lat,
		Lng:         lng,
		Label:       label,
		Provider:    "opencage",
		UpdatedAt:   time.Now().UTC(),
	}

	if err := r.store.UpsertCache(ctx, entry); err != nil {
		return ResolveResult{Status: "error", Name: name, Source: "opencage", Error: err.Error()}
	}

	return ResolveResult{
		Status: "resolved",
		Name:   name,
		Lat:    lat,
		Lng:    lng,
		Label:  label,
		Source: "opencage",
	}
}

type openCageResponse struct {
	Results []struct {
		Formatted string `json:"formatted"`
		Geometry  struct {
			Lat float64 `json:"lat"`
			Lng float64 `json:"lng"`
		} `json:"geometry"`
	} `json:"results"`
	Status struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"status"`
}

func (c *OpenCageClient) Geocode(ctx context.Context, stopName, countryHint string) (float64, float64, string, bool, error) {
	if strings.TrimSpace(c.apiKey) == "" {
		return 0, 0, "", false, errors.New("missing OpenCage API key")
	}

	queryText := stopName
	if strings.TrimSpace(countryHint) != "" {
		queryText = fmt.Sprintf("%s, %s", stopName, countryHint)
	}

	endpoint, err := url.Parse("https://api.opencagedata.com/geocode/v1/json")
	if err != nil {
		return 0, 0, "", false, fmt.Errorf("parse OpenCage url: %w", err)
	}

	params := endpoint.Query()
	params.Set("q", queryText)
	params.Set("key", c.apiKey)
	params.Set("limit", "1")
	params.Set("no_annotations", "1")
	params.Set("language", "en")
	endpoint.RawQuery = params.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return 0, 0, "", false, fmt.Errorf("build OpenCage request: %w", err)
	}
	req.Header.Set("User-Agent", "travel-lines-backend/1.0")

	res, err := c.httpClient.Do(req)
	if err != nil {
		return 0, 0, "", false, fmt.Errorf("perform OpenCage request: %w", err)
	}
	defer res.Body.Close()

	if res.StatusCode >= 400 {
		return 0, 0, "", false, fmt.Errorf("OpenCage request failed: %s", res.Status)
	}

	var parsed openCageResponse
	if err := json.NewDecoder(res.Body).Decode(&parsed); err != nil {
		return 0, 0, "", false, fmt.Errorf("decode OpenCage response: %w", err)
	}

	if len(parsed.Results) == 0 {
		return 0, 0, "", false, nil
	}

	first := parsed.Results[0]
	return first.Geometry.Lat, first.Geometry.Lng, first.Formatted, true, nil
}
