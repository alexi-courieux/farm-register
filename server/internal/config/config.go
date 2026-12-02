// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package config reads the server's settings from environment variables. The SaaS and
// self-hosted farms run the same binary; only these settings differ (invariant 5).
package config

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	// DatabaseURL is the PostgreSQL URL (FARM_DATABASE_URL). Required.
	DatabaseURL string
	// Listen is the HTTP address (FARM_LISTEN, default :8080).
	Listen string
	// PublicURL is the address people reach the server at, for links in emails (FARM_PUBLIC_URL).
	PublicURL string
	// Signup is "invite" (default: only the first account and invited people) or "open" (FARM_SIGNUP).
	Signup string
	// AdminEmail, if set, is the only address that may create the first account of an invite-only server (FARM_ADMIN_EMAIL).
	AdminEmail string
	// OperatorName and ContactEmail say who runs this server, on the public privacy and account
	// deletion pages (FARM_OPERATOR_NAME, FARM_CONTACT_EMAIL, which falls back to FARM_ADMIN_EMAIL).
	// Without a contact address those pages answer 404: a policy with nobody to write to is no policy.
	OperatorName string
	ContactEmail string
	// DataDir holds attachments (FARM_DATA_DIR, default ./data).
	DataDir string
	// MaxAttachmentBytes caps one upload (FARM_MAX_ATTACHMENT_MB, default 20).
	MaxAttachmentBytes int64
	// SMTPURL is smtp://user:password@host:port, or smtps:// for implicit TLS (FARM_SMTP_URL).
	SMTPURL string
	// MailFrom is the sender address (FARM_MAIL_FROM).
	MailFrom string
	// DevMailLog prints emails, sign-in codes included, to the log instead of sending them
	// (FARM_DEV_MAIL_LOG=true), even if SMTPURL is set. For development only.
	DevMailLog bool
	// DevSMTPNoTLS lets smtp:// send without STARTTLS to any host, not only this machine
	// (FARM_DEV_SMTP_NO_TLS=true): for a mail catcher in another container. Development only.
	DevSMTPNoTLS bool
	// TrustProxy takes the client address from X-Forwarded-For, behind a reverse proxy (FARM_TRUST_PROXY=true).
	TrustProxy bool
	// RateLimitScale multiplies the rate limits (FARM_RATE_LIMIT_SCALE, default 1: 2 allows
	// twice as many requests, 0 turns the limits off).
	RateLimitScale float64
	// RemovedFarmDays is how long a farm its owner removed is kept for support before it is
	// erased (FARM_REMOVED_FARM_DAYS, default 30; 0 erases at once).
	RemovedFarmDays int
	// LogLevel is the least important log line written: debug, info (default), warn or error
	// (FARM_LOG_LEVEL).
	LogLevel slog.Level
	// LogFormat is json (default, one object per line for log collectors) or text (FARM_LOG_FORMAT).
	LogFormat string
	// S3 keeps attachments in an S3-compatible bucket instead of DataDir, when S3.Bucket is set.
	S3 S3Config
	// AndroidCertSHA256 are the SHA-256 fingerprints of the Android app signing keys whose app may
	// use passkeys for this server (FARM_ANDROID_CERT_SHA256, comma-separated, hex with or without
	// colons, as keytool prints them). Served in /.well-known/assetlinks.json (ADR 0015).
	AndroidCertSHA256 [][]byte
	// WebAuthnOrigins are more web origins allowed to use passkeys besides FARM_PUBLIC_URL's
	// (FARM_WEBAUTHN_ORIGINS, comma-separated), such as the app's dev server on localhost.
	WebAuthnOrigins []string
}

// S3Config is an S3-compatible bucket for attachments (FARM_S3_*).
type S3Config struct {
	Endpoint  string // FARM_S3_ENDPOINT, e.g. https://s3.fr-par.scw.cloud
	Region    string // FARM_S3_REGION (default us-east-1, what MinIO expects)
	Bucket    string // FARM_S3_BUCKET
	AccessKey string // FARM_S3_ACCESS_KEY
	SecretKey string // FARM_S3_SECRET_KEY
	PathStyle bool   // FARM_S3_PATH_STYLE=true for MinIO and most self-hosted services
}

func FromEnv() (Config, error) {
	c := Config{
		DatabaseURL:  os.Getenv("FARM_DATABASE_URL"),
		Listen:       envOr("FARM_LISTEN", ":8080"),
		PublicURL:    strings.TrimRight(os.Getenv("FARM_PUBLIC_URL"), "/"),
		Signup:       envOr("FARM_SIGNUP", "invite"),
		DataDir:      envOr("FARM_DATA_DIR", "data"),
		AdminEmail:   strings.ToLower(strings.TrimSpace(os.Getenv("FARM_ADMIN_EMAIL"))),
		SMTPURL:      os.Getenv("FARM_SMTP_URL"),
		OperatorName: strings.TrimSpace(os.Getenv("FARM_OPERATOR_NAME")),
		ContactEmail: strings.ToLower(strings.TrimSpace(os.Getenv("FARM_CONTACT_EMAIL"))),
		MailFrom:     os.Getenv("FARM_MAIL_FROM"),
		LogFormat:    envOr("FARM_LOG_FORMAT", "json"),
	}
	if c.ContactEmail == "" {
		c.ContactEmail = c.AdminEmail
	}
	var problems []string
	if c.DatabaseURL == "" {
		problems = append(problems, "FARM_DATABASE_URL is required")
	}
	if err := c.LogLevel.UnmarshalText([]byte(envOr("FARM_LOG_LEVEL", "info"))); err != nil {
		problems = append(problems, "FARM_LOG_LEVEL must be debug, info, warn or error")
	}
	if c.LogFormat != "json" && c.LogFormat != "text" {
		problems = append(problems, "FARM_LOG_FORMAT must be json or text")
	}
	if c.Signup != "invite" && c.Signup != "open" {
		problems = append(problems, "FARM_SIGNUP must be invite or open")
	}
	mb, err := strconv.Atoi(envOr("FARM_MAX_ATTACHMENT_MB", "20"))
	if err != nil || mb < 1 {
		problems = append(problems, "FARM_MAX_ATTACHMENT_MB must be a positive number")
	}
	c.MaxAttachmentBytes = int64(mb) << 20
	days, err := strconv.Atoi(envOr("FARM_REMOVED_FARM_DAYS", "30"))
	if err != nil || days < 0 || days > 3650 {
		problems = append(problems, "FARM_REMOVED_FARM_DAYS must be a number of days (0 to erase at once)")
	}
	c.RemovedFarmDays = days
	scale, err := strconv.ParseFloat(envOr("FARM_RATE_LIMIT_SCALE", "1"), 64)
	if err != nil || !(scale == 0 || (scale >= 0.01 && scale <= 1000)) {
		problems = append(problems, "FARM_RATE_LIMIT_SCALE must be 0 (no limits) or a number from 0.01 to 1000")
	}
	c.RateLimitScale = scale
	if c.DevMailLog, err = boolEnv("FARM_DEV_MAIL_LOG"); err != nil {
		problems = append(problems, err.Error())
	}
	if c.DevSMTPNoTLS, err = boolEnv("FARM_DEV_SMTP_NO_TLS"); err != nil {
		problems = append(problems, err.Error())
	}
	if c.TrustProxy, err = boolEnv("FARM_TRUST_PROXY"); err != nil {
		problems = append(problems, err.Error())
	}
	c.S3 = S3Config{
		Endpoint:  os.Getenv("FARM_S3_ENDPOINT"),
		Region:    envOr("FARM_S3_REGION", "us-east-1"),
		Bucket:    os.Getenv("FARM_S3_BUCKET"),
		AccessKey: os.Getenv("FARM_S3_ACCESS_KEY"),
		SecretKey: os.Getenv("FARM_S3_SECRET_KEY"),
	}
	if c.S3.PathStyle, err = boolEnv("FARM_S3_PATH_STYLE"); err != nil {
		problems = append(problems, err.Error())
	}
	if c.S3.Bucket != "" {
		if u, err := url.Parse(c.S3.Endpoint); err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
			problems = append(problems, "FARM_S3_ENDPOINT must look like https://s3.example.org")
		}
		if c.S3.AccessKey == "" || c.S3.SecretKey == "" {
			problems = append(problems, "FARM_S3_ACCESS_KEY and FARM_S3_SECRET_KEY are required with FARM_S3_BUCKET")
		}
	}
	if c.PublicURL != "" {
		if u, err := url.Parse(c.PublicURL); err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || (u.Path != "" && u.Path != "/") {
			problems = append(problems, "FARM_PUBLIC_URL must look like https://farm.example.org")
		}
	}
	for _, f := range splitList(os.Getenv("FARM_ANDROID_CERT_SHA256")) {
		b, err := hex.DecodeString(strings.ReplaceAll(f, ":", ""))
		if err != nil || len(b) != sha256.Size {
			problems = append(problems, "FARM_ANDROID_CERT_SHA256 must be SHA-256 fingerprints such as AB:CD:...")
			break
		}
		c.AndroidCertSHA256 = append(c.AndroidCertSHA256, b)
	}
	for _, o := range splitList(os.Getenv("FARM_WEBAUTHN_ORIGINS")) {
		o = strings.ToLower(strings.TrimRight(o, "/"))
		u, err := url.Parse(o)
		local := err == nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
		if err != nil || u.Host == "" || u.Path != "" || !(u.Scheme == "https" || (u.Scheme == "http" && local)) {
			problems = append(problems, "FARM_WEBAUTHN_ORIGINS must be https:// origins (or http://localhost:<port> for development)")
			break
		}
		c.WebAuthnOrigins = append(c.WebAuthnOrigins, o)
	}
	if c.SMTPURL != "" {
		if u, err := url.Parse(c.SMTPURL); err != nil || (u.Scheme != "smtp" && u.Scheme != "smtps") || u.Host == "" {
			problems = append(problems, "FARM_SMTP_URL must look like smtp://user:password@host:587")
		}
		if c.MailFrom == "" {
			problems = append(problems, "FARM_MAIL_FROM is required with FARM_SMTP_URL")
		}
	}
	if len(problems) > 0 {
		return c, errors.New(strings.Join(problems, "; "))
	}
	return c, nil
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func splitList(v string) []string {
	var out []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func boolEnv(key string) (bool, error) {
	v := os.Getenv(key)
	if v == "" {
		return false, nil
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return false, fmt.Errorf("%s must be true or false", key)
	}
	return b, nil
}
