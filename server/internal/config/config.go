// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package config reads the server's settings from environment variables. The SaaS and
// self-hosted farms run the same binary; only these settings differ (invariant 5).
package config

import (
	"errors"
	"fmt"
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
	// DataDir holds attachments (FARM_DATA_DIR, default ./data).
	DataDir string
	// MaxAttachmentBytes caps one upload (FARM_MAX_ATTACHMENT_MB, default 20).
	MaxAttachmentBytes int64
	// SMTPURL is smtp://user:password@host:port, or smtps:// for implicit TLS (FARM_SMTP_URL).
	SMTPURL string
	// MailFrom is the sender address (FARM_MAIL_FROM).
	MailFrom string
	// DevMailLog prints emails, sign-in codes included, to the log instead of sending them
	// (FARM_DEV_MAIL_LOG=true). For development only.
	DevMailLog bool
	// TrustProxy takes the client address from X-Forwarded-For, behind a reverse proxy (FARM_TRUST_PROXY=true).
	TrustProxy bool
}

func FromEnv() (Config, error) {
	c := Config{
		DatabaseURL: os.Getenv("FARM_DATABASE_URL"),
		Listen:      envOr("FARM_LISTEN", ":8080"),
		PublicURL:   strings.TrimRight(os.Getenv("FARM_PUBLIC_URL"), "/"),
		Signup:      envOr("FARM_SIGNUP", "invite"),
		DataDir:     envOr("FARM_DATA_DIR", "data"),
		AdminEmail:  strings.ToLower(strings.TrimSpace(os.Getenv("FARM_ADMIN_EMAIL"))),
		SMTPURL:     os.Getenv("FARM_SMTP_URL"),
		MailFrom:    os.Getenv("FARM_MAIL_FROM"),
	}
	var problems []string
	if c.DatabaseURL == "" {
		problems = append(problems, "FARM_DATABASE_URL is required")
	}
	if c.Signup != "invite" && c.Signup != "open" {
		problems = append(problems, "FARM_SIGNUP must be invite or open")
	}
	mb, err := strconv.Atoi(envOr("FARM_MAX_ATTACHMENT_MB", "20"))
	if err != nil || mb < 1 {
		problems = append(problems, "FARM_MAX_ATTACHMENT_MB must be a positive number")
	}
	c.MaxAttachmentBytes = int64(mb) << 20
	if c.DevMailLog, err = boolEnv("FARM_DEV_MAIL_LOG"); err != nil {
		problems = append(problems, err.Error())
	}
	if c.TrustProxy, err = boolEnv("FARM_TRUST_PROXY"); err != nil {
		problems = append(problems, err.Error())
	}
	if c.DevMailLog && c.SMTPURL != "" {
		problems = append(problems, "set FARM_SMTP_URL or FARM_DEV_MAIL_LOG, not both (with both, it isn't clear where sign-in codes go)")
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
