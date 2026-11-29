// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Rate limiting (docs/self-hosting/README.md, Rate limits). Token buckets kept in memory, per
// server process: a client may send a burst, then a steady rate. Layers, cheapest first:
//
//   - every API request, per client address, before any database work;
//   - requests with a token that matches no device, per client address (checked before the
//     lookup, so guessing tokens can't keep the database busy);
//   - every signed-in request, per account, whatever address it comes from;
//   - sign-in (codes asked per address and per email, codes tried per address);
//   - heavy requests per account: whole-log exports and imports, attachment uploads.
//
// The limits are generous for a farm: a phone's first sync of a large register (pages of 500
// events, one upload per photo) stays well under them, as does a farm's whole team behind
// one internet box. FARM_RATE_LIMIT_SCALE multiplies them all (0 turns them off).

// rule allows burst requests at once, then one more every interval.
type rule struct {
	burst    float64
	interval time.Duration
}

var (
	ruleAddress    = rule{burst: 300, interval: 100 * time.Millisecond} // 10/s per address
	ruleBadToken   = rule{burst: 30, interval: 10 * time.Second}        // 6/min per address
	ruleAccount    = rule{burst: 600, interval: 100 * time.Millisecond} // 10/s per account
	ruleCodeStart  = rule{burst: 30, interval: 30 * time.Second}        // codes asked per address
	ruleCodeEmail  = rule{burst: 5, interval: 3 * time.Minute}          // codes asked per email and address
	ruleMailbox    = rule{burst: 20, interval: 6 * time.Minute}         // codes asked per email (10 an hour)
	ruleCodeVerify = rule{burst: 30, interval: 30 * time.Second}        // codes tried per address
	ruleBulk       = rule{burst: 10, interval: 2 * time.Minute}         // exports and imports per account
	ruleUpload     = rule{burst: 200, interval: 3 * time.Second}        // attachment uploads per account
)

type limits struct {
	address, badToken, account, codeStart, codeEmail, mailbox, codeVerify, bulk, upload *buckets
}

// newLimits builds the limiters, each rule scaled by scale (more allowed above 1); nil when scale is 0.
func newLimits(scale float64) *limits {
	if scale <= 0 {
		return nil
	}
	b := func(r rule) *buckets {
		return newBuckets(math.Max(1, r.burst*scale), time.Duration(float64(r.interval)/scale))
	}
	return &limits{
		address: b(ruleAddress), badToken: b(ruleBadToken), account: b(ruleAccount),
		codeStart: b(ruleCodeStart), codeEmail: b(ruleCodeEmail), mailbox: b(ruleMailbox), codeVerify: b(ruleCodeVerify),
		bulk: b(ruleBulk), upload: b(ruleUpload),
	}
}

// buckets is one token bucket per key (a client address, an account, an email address).
type buckets struct {
	mu        sync.Mutex
	burst     float64
	interval  time.Duration
	m         map[string]*bucket
	lastSweep time.Time
}

type bucket struct {
	tokens float64
	at     time.Time
}

// maxKeys bounds the memory a flood of addresses can take: past it, full buckets are dropped,
// and if that isn't enough, a random part of the rest (a reset lets some requests through,
// which is better than refusing everyone; a random part, not all, so a flood of new keys
// can't reliably reset one bucket it wants emptied).
const maxKeys = 200_000

func newBuckets(burst float64, interval time.Duration) *buckets {
	return &buckets{burst: burst, interval: interval, m: map[string]*bucket{}}
}

// refill returns key's bucket brought up to now. Called with mu held.
func (l *buckets) refill(key string, now time.Time) *bucket {
	l.sweep(now)
	b, ok := l.m[key]
	if !ok {
		b = &bucket{tokens: l.burst, at: now}
		l.m[key] = b
		return b
	}
	if elapsed := now.Sub(b.at); elapsed > 0 {
		b.tokens = math.Min(l.burst, b.tokens+float64(elapsed)/float64(l.interval))
		b.at = now
	}
	return b
}

// take spends one request for key. When none is left it returns false and how long until one is;
// a refused request spends nothing, so a client that waits as told gets through.
func (l *buckets) take(key string, now time.Time) (bool, time.Duration) {
	if l == nil {
		return true, 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	b := l.refill(key, now)
	if b.tokens >= 1 {
		b.tokens--
		return true, 0
	}
	return false, l.wait(b)
}

// check is take without spending: whether key still has a request left.
func (l *buckets) check(key string, now time.Time) (bool, time.Duration) {
	if l == nil {
		return true, 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	b := l.refill(key, now)
	if b.tokens >= 1 {
		return true, 0
	}
	return false, l.wait(b)
}

func (l *buckets) wait(b *bucket) time.Duration {
	return time.Duration((1 - b.tokens) * float64(l.interval))
}

// sweep drops the buckets that have filled up again (the same as no bucket), once a minute
// or when there are too many. Called with mu held.
func (l *buckets) sweep(now time.Time) {
	if now.Sub(l.lastSweep) < time.Minute && (len(l.m) < maxKeys || now.Sub(l.lastSweep) < time.Second) {
		return
	}
	l.lastSweep = now
	for k, b := range l.m {
		if b.tokens+float64(now.Sub(b.at))/float64(l.interval) >= l.burst {
			delete(l.m, k)
		}
	}
	// Map order is random: drop a random quarter.
	for k := range l.m {
		if len(l.m) < maxKeys*3/4 {
			break
		}
		delete(l.m, k)
	}
}

// limitKey is the client address a limit counts under: an IPv6 address by its /64, which one
// household or phone usually has whole (counting each address would let it walk around the limit).
func limitKey(ip string) string {
	parsed := net.ParseIP(ip)
	if parsed == nil {
		return ip
	}
	if v4 := parsed.To4(); v4 != nil {
		return v4.String()
	}
	return parsed.Mask(net.CIDRMask(64, 128)).String() + "/64"
}

// limited takes one request from l for key; when refused it answers 429 with Retry-After and
// returns false. which names the limit on the access log line.
func (s *Server) limited(w http.ResponseWriter, r *http.Request, l *buckets, key, which, message string) bool {
	ok, wait := l.take(key, s.clock())
	if !ok {
		s.tooMany(w, r, wait, which, message)
	}
	return !ok
}

func (s *Server) tooMany(w http.ResponseWriter, r *http.Request, wait time.Duration, which, message string) {
	secs := max(1, int(math.Ceil(wait.Seconds())))
	w.Header().Set("Retry-After", strconv.Itoa(secs))
	noteAttrs(r.Context(), true, "limit", which, "retry_after_s", secs)
	writeError(w, http.StatusTooManyRequests, "rate_limited", message)
}

const (
	msgSlowDown = "Too many requests; try again later"
)

// limitAddresses applies the per-address limit to every API request but CORS preflights.
func (s *Server) limitAddresses(next http.Handler) http.Handler {
	if s.limits == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/v1/") && r.Method != http.MethodOptions {
			if s.limited(w, r, s.limits.address, limitKey(s.clientIP(r)), "address", msgSlowDown) {
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// perAccount limits h per signed-in account by the limiter kind picks (heavy requests: exports,
// imports, uploads).
func (s *Server) perAccount(kind func(*limits) *buckets, which string, h farmHandler) farmHandler {
	return func(w http.ResponseWriter, r *http.Request, a access) error {
		if s.limited(w, r, s.lim(kind), a.user.ID.String(), which, "You have done this many times in a short while; try again in a few minutes") {
			return nil
		}
		return h(w, r, a)
	}
}

// lim returns the limiter kind picks, nil (no limit) when limits are off.
func (s *Server) lim(kind func(*limits) *buckets) *buckets {
	if s.limits == nil {
		return nil
	}
	return kind(s.limits)
}

func badTokens(l *limits) *buckets    { return l.badToken }
func accounts(l *limits) *buckets     { return l.account }
func codeStarts(l *limits) *buckets   { return l.codeStart }
func codeEmails(l *limits) *buckets   { return l.codeEmail }
func codeMailbox(l *limits) *buckets  { return l.mailbox }
func codeVerifies(l *limits) *buckets { return l.codeVerify }

// windowCounter counts events per key in fixed windows (security warnings per client address,
// logRequests): unlike a limit it says how many there were, so a line can mark the cut-off.
type windowCounter struct {
	mu        sync.Mutex
	lastSweep time.Time
	window    time.Duration
	counts    map[string]*windowCount
}

type windowCount struct {
	start time.Time
	n     int
}

func newWindowCounter(window time.Duration) *windowCounter {
	return &windowCounter{window: window, counts: map[string]*windowCount{}}
}

// count counts one more for key and returns how many there were in this window.
func (l *windowCounter) count(key string, now time.Time) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.counts) > maxKeys && now.Sub(l.lastSweep) >= time.Second {
		l.lastSweep = now
		for k, c := range l.counts {
			if now.Sub(c.start) > l.window {
				delete(l.counts, k)
			}
		}
		for k := range l.counts {
			if len(l.counts) < maxKeys*3/4 {
				break
			}
			delete(l.counts, k)
		}
	}
	c, ok := l.counts[key]
	if !ok || now.Sub(c.start) > l.window {
		l.counts[key] = &windowCount{start: now, n: 1}
		return 1
	}
	c.n++
	return c.n
}
