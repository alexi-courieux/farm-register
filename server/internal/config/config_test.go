// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package config

import (
	"strings"
	"testing"
)

func TestDevMailLogAndSMTPTogetherRefused(t *testing.T) {
	t.Setenv("FARM_DATABASE_URL", "postgres://localhost/db")
	t.Setenv("FARM_SMTP_URL", "smtp://user:password@smtp.example.org:587")
	t.Setenv("FARM_MAIL_FROM", "Farm <farm@example.org>")
	t.Setenv("FARM_DEV_MAIL_LOG", "true")
	if _, err := FromEnv(); err == nil || !strings.Contains(err.Error(), "not both") {
		t.Fatalf("want an error about FARM_SMTP_URL and FARM_DEV_MAIL_LOG, got %v", err)
	}

	t.Setenv("FARM_DEV_MAIL_LOG", "false")
	if _, err := FromEnv(); err != nil {
		t.Fatalf("SMTP alone: %v", err)
	}
}
