// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"testing"
	"time"
)

func TestBucketsBurstThenSteadyRate(t *testing.T) {
	l := newBuckets(3, 10*time.Second)
	now := time.Date(2026, 11, 29, 10, 0, 0, 0, time.UTC)
	for i := range 3 {
		if ok, _ := l.take("a", now); !ok {
			t.Fatalf("request %d of the burst refused", i+1)
		}
	}
	ok, wait := l.take("a", now)
	if ok || wait != 10*time.Second {
		t.Fatalf("past the burst: ok=%v wait=%v, want refused for 10s", ok, wait)
	}
	// Another key has its own bucket.
	if ok, _ := l.take("b", now); !ok {
		t.Error("another key refused")
	}
	// Refused requests spend nothing: after the wait told, one goes through.
	for range 5 {
		l.take("a", now.Add(4*time.Second))
	}
	if ok, wait := l.take("a", now.Add(4*time.Second)); ok || wait != 6*time.Second {
		t.Errorf("4s later: ok=%v wait=%v, want refused for 6s", ok, wait)
	}
	if ok, _ := l.take("a", now.Add(10*time.Second)); !ok {
		t.Error("after the wait: refused")
	}
	// check doesn't spend.
	later := now.Add(time.Hour)
	for range 10 {
		if ok, _ := l.check("a", later); !ok {
			t.Fatal("check spent a request")
		}
	}
	// A bucket never holds more than its burst.
	for range 3 {
		l.take("a", later)
	}
	if ok, _ := l.take("a", later); ok {
		t.Error("an hour's rest gave more than the burst")
	}
}

func TestBucketsSweepFullOnes(t *testing.T) {
	l := newBuckets(2, 10*time.Second)
	now := time.Date(2026, 11, 29, 10, 0, 0, 0, time.UTC)
	l.take("idle", now)
	l.take("busy", now.Add(59*time.Second))
	l.take("busy", now.Add(59*time.Second))
	l.take("new", now.Add(61*time.Second))
	if _, ok := l.m["idle"]; ok {
		t.Error("a bucket full again was kept")
	}
	if _, ok := l.m["busy"]; !ok {
		t.Error("a bucket still in use was dropped")
	}
}

func TestNilBucketsAllow(t *testing.T) {
	var l *buckets
	if ok, _ := l.take("a", time.Now()); !ok {
		t.Error("no limiter refused")
	}
	if newLimits(0) != nil {
		t.Error("scale 0 should turn limits off")
	}
	if l := newLimits(2); l.codeEmail.burst != 10 || l.codeEmail.interval != 90*time.Second {
		t.Errorf("scale 2: burst %v every %v", l.codeEmail.burst, l.codeEmail.interval)
	}
}

func TestLimitKey(t *testing.T) {
	for in, want := range map[string]string{
		"203.0.113.7":          "203.0.113.7",
		"2001:db8:1:2:aaaa::1": "2001:db8:1:2::/64",
		"2001:db8:1:2:bbbb::9": "2001:db8:1:2::/64",
		"::ffff:203.0.113.7":   "203.0.113.7",
		"not an address":       "not an address",
	} {
		if got := limitKey(in); got != want {
			t.Errorf("limitKey(%q) = %q, want %q", in, got, want)
		}
	}
}
