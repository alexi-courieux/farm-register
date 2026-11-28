// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package mail

import (
	"errors"
	"io"
	"mime"
	"mime/multipart"
	netmail "net/mail"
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

func TestCodesAreShownInGroupsOfFour(t *testing.T) {
	if got := groupCode("12345678"); strings.Join(got, "|") != "1234|5678" {
		t.Fatalf("got %q", got)
	}
	for _, m := range []Message{SignInCode("a@example.org", "en", "12345678"), DeviceSignOutCode("a@example.org", "fr", "12345678")} {
		if !strings.Contains(m.Subject, "1234 5678") || !strings.Contains(m.Body, "1234 5678") {
			t.Errorf("code not grouped: %q\n%s", m.Subject, m.Body)
		}
		if !strings.Contains(m.HTML, ">1234<") || !strings.Contains(m.HTML, ">5678<") {
			t.Errorf("code not grouped in the HTML part")
		}
	}
}

func TestEachEmailHasItsOwnWords(t *testing.T) {
	in, out := SignInCode("a@example.org", "en", "12345678"), DeviceSignOutCode("a@example.org", "en", "12345678")
	if in.Subject == out.Subject || !strings.Contains(out.Body, "sign a device out") {
		t.Fatalf("the sign-out code needs its own email: %q / %q", in.Subject, out.Subject)
	}
	if fr := DeviceSignOutCode("a@example.org", "fr", "12345678"); !strings.Contains(fr.HTML, `lang="fr"`) || !strings.Contains(fr.Subject, "déconnecter") {
		t.Fatalf("French: %q", fr.Subject)
	}
}

func TestNamesAreEscapedInTheHTML(t *testing.T) {
	m := DeviceSignedOut("a@example.org", "en", `<script>x</script>`, "Laptop")
	if strings.Contains(m.HTML, "<script>x") || !strings.Contains(m.Body, "<script>x</script>") {
		t.Fatal("a device name must be escaped in HTML and kept as is in text")
	}
	inv := Invitation("a@example.org", "en", `Ferme "<b>"`, "Sam", "fri_abc", "https://farm.example.org")
	if strings.Contains(inv.HTML, "<b>") || !strings.Contains(inv.HTML, "https://farm.example.org/join#token=fri_abc") {
		t.Fatalf("invitation HTML: escaping or link wrong")
	}
	if noLink := Invitation("a@example.org", "en", "Ferme", "Sam", "fri_abc", ""); strings.Contains(noLink.HTML, "/join") || !strings.Contains(noLink.Body, "fri_abc") {
		t.Fatal("without a public URL there is no link, only the code")
	}
}

func TestMimeBodyHasTextAndHTML(t *testing.T) {
	m := SignInCode("a@example.org", "fr", "12345678")
	raw := "From: x@example.org\r\nTo: a@example.org\r\n" + string(mimeBody(m))
	msg, err := netmail.ReadMessage(strings.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	_, params, err := mime.ParseMediaType(msg.Header.Get("Content-Type"))
	if err != nil {
		t.Fatal(err)
	}
	r := multipart.NewReader(msg.Body, params["boundary"])
	var types []string
	for {
		p, err := r.NextPart() // decodes quoted-printable
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(p)
		types = append(types, p.Header.Get("Content-Type"))
		if !strings.Contains(string(b), "1234") || !strings.Contains(string(b), "valable 15") {
			t.Errorf("%s part lost its text", p.Header.Get("Content-Type"))
		}
	}
	if strings.Join(types, ",") != "text/plain; charset=utf-8,text/html; charset=utf-8" {
		t.Fatalf("parts: %v", types)
	}
	for _, line := range strings.Split(raw, "\r\n") {
		if len(line) > 998 {
			t.Fatal("a line is over SMTP's limit")
		}
	}
}
