// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
)

// Request logging (docs/self-hosting/README.md, Logs). One line per API request, with IDs only: never a
// body, an email address or a token (events hold personal data and health records). A client
// address is logged only on security lines (rate limits, wrong codes, refused access).

// requestIDHeader names the request in answers, so a farmer's error can be found in the log.
// The server always names requests itself: a proxy's ID, which a client may have set if the
// proxy passes the header on, is only logged beside it (upstream_request_id).
const requestIDHeader = "X-Request-Id"

var validRequestID = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,128}$`)

// reqLog is what the access log line says about one request; handlers add to it as they learn.
type reqLog struct {
	id       string
	upstream string
	user     string
	device   string
	// platform is what the device said it is at sign-in (android, ios, web).
	platform string
	farm     string
	// code is the error code answered, if any.
	code string
	// warn raises the line to a warning (events refused in a push).
	warn  bool
	attrs []any
}

type reqLogKey struct{}

func reqInfo(ctx context.Context) *reqLog {
	l, _ := ctx.Value(reqLogKey{}).(*reqLog)
	return l
}

// logFor is the server's logger with this request's ID, for lines written while handling it.
func (s *Server) logFor(ctx context.Context) *slog.Logger {
	if l := reqInfo(ctx); l != nil {
		return s.log.With("request_id", l.id)
	}
	return s.log
}

// noteSession and noteFarm put who is asking, and about which farm, on the access log line.
func noteSession(ctx context.Context, sess session) {
	if l := reqInfo(ctx); l != nil {
		l.user, l.device, l.platform = sess.user.ID.String(), sess.device.ID.String(), platformOf(sess.device.Platform)
	}
}

func noteFarm(ctx context.Context, farmID uuid.UUID) {
	if l := reqInfo(ctx); l != nil {
		l.farm = farmID.String()
	}
}

// noteAttrs adds key-value pairs to the access log line; warn raises it to a warning.
func noteAttrs(ctx context.Context, warn bool, attrs ...any) {
	if l := reqInfo(ctx); l != nil {
		l.attrs = append(l.attrs, attrs...)
		l.warn = l.warn || warn
	}
}

// platformOf is the device's platform as one of a few words: the device sends free text.
func platformOf(p string) string {
	switch p = strings.ToLower(p); p {
	case "android", "ios", "web":
		return p
	}
	return "other"
}

// securityCodes are answers worth a warning: someone guessing codes, hitting limits, or using
// access they don't have (or no longer have). A signed-out or revoked token (unauthenticated,
// device_signed_out) is not one: that is a farmer's own phone syncing until it learns, and a
// guessed token can't succeed.
var securityCodes = map[string]bool{
	"rate_limited":        true,
	"invalid_code":        true,
	"invalid_passkey":     true,
	"signup_closed":       true,
	"code_required":       true,
	"wrong_account":       true,
	"farm_access_revoked": true,
	"farm_access_expired": true,
	"forbidden":           true,
}

// Security warnings per client address: past warnPerAddress in warnWindow, one line says the
// rest are left out, so a flood can't rotate the evidence out of the log.
const (
	warnPerAddress = 100
	warnWindow     = 10 * time.Minute
)

type statusWriter struct {
	http.ResponseWriter
	status int
	info   *reqLog
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// noteCode records the error code answered (called by writeError), through any writer that
// wraps ours.
func noteCode(w http.ResponseWriter, code string) {
	for w != nil {
		if sw, ok := w.(*statusWriter); ok {
			sw.info.code = code
			return
		}
		u, ok := w.(interface{ Unwrap() http.ResponseWriter })
		if !ok {
			return
		}
		w = u.Unwrap()
	}
}

// errAttrs describes a server fault for the log. A PostgreSQL error is logged by its code and
// the constraint or table involved, never its message, which may quote the value refused.
func errAttrs(err error) []any {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		return []any{"err", fmt.Sprintf("postgres %s", pg.Code), "constraint", pg.ConstraintName, "table", pg.TableName}
	}
	return []any{"err", err}
}

// logRequests names each API request (X-Request-Id) and logs its route, status, error code,
// duration and who asked about which farm, as IDs. Never bodies: they hold personal data.
func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/v1/") {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		info := &reqLog{id: uuid.Must(uuid.NewV7()).String()}
		if id := r.Header.Get(requestIDHeader); s.cfg.TrustProxy && validRequestID.MatchString(id) {
			info.upstream = id
		}
		w.Header().Set(requestIDHeader, info.id)
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK, info: info}
		r = r.WithContext(context.WithValue(r.Context(), reqLogKey{}, info))
		next.ServeHTTP(sw, r)

		level := slog.LevelInfo
		security := securityCodes[info.code]
		switch {
		case sw.status >= 500:
			level = slog.LevelError
		case security || info.warn:
			level = slog.LevelWarn
		}
		if !s.log.Enabled(r.Context(), level) {
			return
		}
		var ip string
		if level == slog.LevelWarn {
			ip = s.clientIP(r)
			switch n := s.warnings.count(limitKey(ip), time.Now()); {
			case n == warnPerAddress+1:
				s.log.Warn("more security warnings from this address are left out", "ip", ip, "for_minutes", int(warnWindow.Minutes()))
				return
			case n > warnPerAddress:
				return
			}
		}
		attrs := []any{
			"request_id", info.id, "method", r.Method, "route", routeOf(r),
			"status", sw.status, "duration_ms", time.Since(start).Milliseconds(),
		}
		for _, kv := range [][2]string{{"upstream_request_id", info.upstream}, {"code", info.code}, {"user_id", info.user}, {"device_id", info.device}, {"platform", info.platform}, {"farm_id", info.farm}} {
			if kv[1] != "" {
				attrs = append(attrs, kv[0], kv[1])
			}
		}
		if ip != "" {
			attrs = append(attrs, "ip", ip)
		}
		attrs = append(attrs, info.attrs...)
		s.log.Log(r.Context(), level, "request", attrs...)
	})
}

// routeOf is the matched pattern (no IDs in it, so lines group by endpoint), or "unmatched".
func routeOf(r *http.Request) string {
	if r.Pattern == "" || r.Pattern == "/v1/" {
		return "unmatched"
	}
	return r.Pattern
}

// noteIntake puts a push's or import's outcome on the access log line: how many events were
// accepted, duplicates or refused, and the refusal reasons (codes, never the events). Refusals
// raise the line to a warning: a client out of step with the server, or someone trying.
func noteIntake(r *http.Request, results []apitypes.PushResult) {
	var accepted, duplicate, rejected int
	reasons := map[string]int{}
	for _, res := range results {
		switch res.Status {
		case apitypes.Accepted:
			accepted++
		case apitypes.Duplicate:
			duplicate++
		default:
			rejected++
			if res.Reason != nil {
				reasons[*res.Reason]++
			}
		}
	}
	attrs := []any{"accepted", accepted, "duplicate", duplicate, "rejected", rejected}
	if rejected > 0 {
		attrs = append(attrs, "reasons", reasons)
	}
	noteAttrs(r.Context(), rejected > 0, attrs...)
}
