// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package mail sends the server's few emails (sign-in and sign-out codes, the device sign-out
// notice, invitations) in English or French, as plain text and as HTML styled like the app.
package mail

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	netmail "net/mail"
	"net/smtp"
	"net/textproto"
	"net/url"
	"strings"
	"sync"
	"time"
)

type Message struct {
	To      string
	Subject string
	// Body is the plain-text part; HTML the same words styled like the app (see templates.go).
	Body string
	HTML string
}

type Mailer interface {
	Send(ctx context.Context, m Message) error
	// Enabled reports whether mail actually leaves the server.
	Enabled() bool
}

// --- Senders --------------------------------------------------------------------

// SMTP sends through an SMTP server: smtp:// with STARTTLS, or smtps:// with implicit TLS.
type SMTP struct {
	URL *url.URL
	// From is the sender, "Name <address>" or a bare address.
	From *netmail.Address
	// AllowPlain sends without STARTTLS to a server that doesn't offer it, on any host
	// (FARM_DEV_SMTP_NO_TLS: a mail catcher in another container). Development only.
	AllowPlain bool
}

func NewSMTP(rawURL, from string) (*SMTP, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, err
	}
	a, err := netmail.ParseAddress(from)
	if err != nil {
		return nil, fmt.Errorf("FARM_MAIL_FROM must be an address or Name <address>: %w", err)
	}
	return &SMTP{URL: u, From: a}, nil
}

func (s *SMTP) Enabled() bool { return true }

// Send's errors name the step that failed and the SMTP reply code, never an address, so they can be logged.
func (s *SMTP) Send(ctx context.Context, m Message) error {
	host := s.URL.Hostname()
	port := s.URL.Port()
	if port == "" {
		port = map[string]string{"smtp": "587", "smtps": "465"}[s.URL.Scheme]
	}
	addr := net.JoinHostPort(host, port)
	d := net.Dialer{Timeout: 20 * time.Second}
	var conn net.Conn
	var err error
	if s.URL.Scheme == "smtps" {
		conn, err = tls.DialWithDialer(&d, "tcp", addr, &tls.Config{ServerName: host})
	} else {
		conn, err = d.DialContext(ctx, "tcp", addr)
	}
	if err != nil {
		return fmt.Errorf("connect to %s: %w", addr, err)
	}
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	c, err := smtp.NewClient(conn, host)
	if err != nil {
		return step("greeting", err)
	}
	defer c.Close()
	if s.URL.Scheme == "smtp" {
		// Sign-in codes must not cross the network in clear: STARTTLS is required, except to a
		// mail server on this machine (a local relay, or a test catcher).
		if ok, _ := c.Extension("STARTTLS"); ok {
			if err := c.StartTLS(&tls.Config{ServerName: host}); err != nil {
				return step("STARTTLS", err)
			}
		} else if !isLocal(host) && !s.AllowPlain {
			return errors.New("the SMTP server doesn't offer STARTTLS; use smtps:// or a server that does")
		}
	}
	if s.URL.User != nil {
		password, _ := s.URL.User.Password()
		if err := c.Auth(smtp.PlainAuth("", s.URL.User.Username(), password, host)); err != nil {
			return step("login (check the user and password in FARM_SMTP_URL)", err)
		}
	}
	// The envelope takes the bare address; the From header keeps the name.
	if err := c.Mail(s.From.Address); err != nil {
		return step("sender (FARM_MAIL_FROM)", err)
	}
	if err := c.Rcpt(m.To); err != nil {
		return step("recipient", err)
	}
	w, err := c.Data()
	if err != nil {
		return step("data", err)
	}
	headers := "From: " + s.From.String() + "\r\n" +
		"To: " + m.To + "\r\n" +
		"Subject: " + mime.QEncoding.Encode("utf-8", m.Subject) + "\r\n" +
		"Date: " + time.Now().Format(time.RFC1123Z) + "\r\n"
	if _, err := w.Write(append([]byte(headers), mimeBody(m)...)); err != nil {
		return step("data", err)
	}
	if err := w.Close(); err != nil {
		return step("data", err)
	}
	return c.Quit()
}

// mimeBody is the MIME-Version header onwards: the text part alone, or text and HTML as
// alternatives (clients show the last one they can). Quoted-printable keeps every line under
// SMTP's length limit.
func mimeBody(m Message) []byte {
	var b bytes.Buffer
	b.WriteString("MIME-Version: 1.0\r\n")
	if m.HTML == "" {
		b.WriteString("Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n")
		writeQP(&b, m.Body)
		return b.Bytes()
	}
	mw := multipart.NewWriter(&b)
	b.WriteString("Content-Type: multipart/alternative; boundary=\"" + mw.Boundary() + "\"\r\n\r\n")
	for _, part := range []struct{ typ, body string }{{"text/plain", m.Body}, {"text/html", m.HTML}} {
		pw, _ := mw.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {part.typ + "; charset=utf-8"},
			"Content-Transfer-Encoding": {"quoted-printable"},
		})
		writeQP(pw, part.body)
	}
	_ = mw.Close()
	return b.Bytes()
}

// writeQP encodes s as quoted-printable; its line breaks become CRLF.
func writeQP(w io.Writer, s string) {
	q := quotedprintable.NewWriter(w)
	_, _ = q.Write([]byte(s))
	_ = q.Close()
}

// step describes a failed SMTP step. A server's reply text may quote an address, so only its code is kept.
func step(name string, err error) error {
	var reply *textproto.Error
	if errors.As(err, &reply) {
		return fmt.Errorf("SMTP %s refused: reply %d", name, reply.Code)
	}
	if strings.Contains(err.Error(), "@") {
		return fmt.Errorf("SMTP %s failed", name)
	}
	return fmt.Errorf("SMTP %s: %w", name, err)
}

func isLocal(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// Log prints emails to the log instead of sending them (development: the code shows in the terminal).
type Log struct{ Logger *slog.Logger }

func (l Log) Enabled() bool { return true }

func (l Log) Send(_ context.Context, m Message) error {
	l.Logger.Warn("email not sent (FARM_DEV_MAIL_LOG)", "to", m.To, "subject", m.Subject, "body", m.Body)
	return nil
}

// None drops emails: the server has no mail set up. Sign-in by email code can't work then.
type None struct{}

func (None) Enabled() bool                       { return false }
func (None) Send(context.Context, Message) error { return nil }

// Capture keeps emails in memory, for tests.
type Capture struct {
	mu   sync.Mutex
	Sent []Message
}

func (c *Capture) Enabled() bool { return true }

func (c *Capture) Send(_ context.Context, m Message) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.Sent = append(c.Sent, m)
	return nil
}

// Last returns the latest email sent to an address.
func (c *Capture) Last(to string) (Message, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for i := len(c.Sent) - 1; i >= 0; i-- {
		if c.Sent[i].To == to {
			return c.Sent[i], true
		}
	}
	return Message{}, false
}

// Count is how many emails went to an address.
func (c *Capture) Count(to string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	n := 0
	for _, m := range c.Sent {
		if m.To == to {
			n++
		}
	}
	return n
}
