package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type CacheEntry struct {
	StopName    string
	CountryHint string
	Lat         float64
	Lng         float64
	Label       string
	Provider    string
	UpdatedAt   time.Time
}

type SQLiteStore struct {
	db *sql.DB
}

func NewSQLiteStore(dbPath string) (*SQLiteStore, error) {
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite database: %w", err)
	}

	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	store := &SQLiteStore{db: db}
	if err := store.init(); err != nil {
		_ = db.Close()
		return nil, err
	}

	return store, nil
}

func (s *SQLiteStore) init() error {
	const schema = `
CREATE TABLE IF NOT EXISTS geocode_cache (
	cache_key TEXT PRIMARY KEY,
	stop_name TEXT NOT NULL,
	country_hint TEXT NOT NULL,
	lat REAL NOT NULL,
	lng REAL NOT NULL,
	label TEXT NOT NULL,
	provider TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_geocode_cache_stop
ON geocode_cache(stop_name, country_hint);

CREATE TABLE IF NOT EXISTS daily_usage (
	usage_date TEXT PRIMARY KEY,
	request_count INTEGER NOT NULL
);
`

	if _, err := s.db.Exec(schema); err != nil {
		return fmt.Errorf("create sqlite schema: %w", err)
	}

	return nil
}

func NormalizeStopKey(stopName, countryHint string) string {
	normalizedName := strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(stopName)), " "))
	normalizedCountry := strings.ToUpper(strings.TrimSpace(countryHint))
	return normalizedName + "|" + normalizedCountry
}

func (s *SQLiteStore) GetCache(ctx context.Context, stopName, countryHint string) (*CacheEntry, error) {
	key := NormalizeStopKey(stopName, countryHint)

	const query = `
SELECT stop_name, country_hint, lat, lng, label, provider, updated_at
FROM geocode_cache
WHERE cache_key = ?
`

	var row CacheEntry
	var updatedAt string
	err := s.db.QueryRowContext(ctx, query, key).Scan(
		&row.StopName,
		&row.CountryHint,
		&row.Lat,
		&row.Lng,
		&row.Label,
		&row.Provider,
		&updatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("query cache entry: %w", err)
	}

	parsedUpdatedAt, err := time.Parse(time.RFC3339, updatedAt)
	if err == nil {
		row.UpdatedAt = parsedUpdatedAt
	}

	return &row, nil
}

func (s *SQLiteStore) UpsertCache(ctx context.Context, entry CacheEntry) error {
	if entry.Provider == "" {
		entry.Provider = "opencage"
	}
	if entry.UpdatedAt.IsZero() {
		entry.UpdatedAt = time.Now().UTC()
	}

	key := NormalizeStopKey(entry.StopName, entry.CountryHint)

	const query = `
INSERT INTO geocode_cache (cache_key, stop_name, country_hint, lat, lng, label, provider, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(cache_key) DO UPDATE SET
	stop_name = excluded.stop_name,
	country_hint = excluded.country_hint,
	lat = excluded.lat,
	lng = excluded.lng,
	label = excluded.label,
	provider = excluded.provider,
	updated_at = excluded.updated_at
`

	_, err := s.db.ExecContext(
		ctx,
		query,
		key,
		strings.TrimSpace(entry.StopName),
		strings.ToUpper(strings.TrimSpace(entry.CountryHint)),
		entry.Lat,
		entry.Lng,
		strings.TrimSpace(entry.Label),
		entry.Provider,
		entry.UpdatedAt.UTC().Format(time.RFC3339),
	)
	if err != nil {
		return fmt.Errorf("upsert cache entry: %w", err)
	}

	return nil
}

func (s *SQLiteStore) IncrementDailyUsage(ctx context.Context, day time.Time, limit int) (bool, int, error) {
	usageDate := day.UTC().Format("2006-01-02")

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, 0, fmt.Errorf("begin daily usage transaction: %w", err)
	}
	defer func() {
		if err != nil {
			_ = tx.Rollback()
		}
	}()

	if _, err = tx.ExecContext(
		ctx,
		`INSERT INTO daily_usage (usage_date, request_count) VALUES (?, 0) ON CONFLICT(usage_date) DO NOTHING`,
		usageDate,
	); err != nil {
		return false, 0, fmt.Errorf("initialize usage row: %w", err)
	}

	var currentCount int
	if err = tx.QueryRowContext(
		ctx,
		`SELECT request_count FROM daily_usage WHERE usage_date = ?`,
		usageDate,
	).Scan(&currentCount); err != nil {
		return false, 0, fmt.Errorf("read usage count: %w", err)
	}

	if limit > 0 && currentCount >= limit {
		if rollbackErr := tx.Rollback(); rollbackErr != nil {
			return false, 0, fmt.Errorf("rollback usage transaction: %v (original err: %w)", rollbackErr, err)
		}
		return false, currentCount, nil
	}

	newCount := currentCount + 1
	if _, err = tx.ExecContext(
		ctx,
		`UPDATE daily_usage SET request_count = ? WHERE usage_date = ?`,
		newCount,
		usageDate,
	); err != nil {
		return false, 0, fmt.Errorf("update usage count: %w", err)
	}

	if err = tx.Commit(); err != nil {
		return false, 0, fmt.Errorf("commit usage transaction: %w", err)
	}

	return true, newCount, nil
}

func (s *SQLiteStore) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}
