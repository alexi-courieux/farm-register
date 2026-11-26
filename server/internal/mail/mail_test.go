// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package mail

import (
	"errors"
	"net/textproto"
	"strings"
	"testing"
)

func TestNewSMTPSplitsTheSender(t *testing.T) {
	s, err := NewSMTP("smtps://u:p@smtp.example.org:465", "Farm Register App <farm@example.org>")
	if err != nil {
		t.Fatal(err)
	}
	if s.From.Address != "farm@example.org" || s.From.Name != "Farm Register App" {
		t.Fatalf("got %+v", s.From)
	}
	if _, err := NewSMTP("smtps://u:p@smtp.example.org:465", "not an address"); err == nil {
		t.Fatal("want an error for a sender that isn't an address")
	}
}

func TestStepErrorsHideAddresses(t *testing.T) {
	err := step("recipient", &textproto.Error{Code: 550, Msg: "5.1.1 <someone@example.org>: user unknown"})
	if got := err.Error(); got != "SMTP recipient refused: reply 550" {
		t.Fatalf("got %q", got)
	}
	err = step("data", errors.New("broken pipe writing to someone@example.org"))
	if strings.Contains(err.Error(), "@") {
		t.Fatalf("address leaked: %q", err)
	}
}
