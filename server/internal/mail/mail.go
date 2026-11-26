// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package mail sends the server's few emails: sign-in codes and invitations, in English or French.
package mail

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"mime"
	"net"
	"net/smtp"
	"net/url"
	"strings"
	"sync"
	"time"
)

type Message struct {
	To      string
	Subject string
	Body    string
}

type Mailer interface {
	Send(ctx context.Context, m Message) error
	// Enabled reports whether mail actually leaves the server.
	Enabled() bool
}

// --- Texts ----------------------------------------------------------------------

func lang(l string) string {
	if l == "fr" {
		return "fr"
	}
	return "en"
}

// SignInCode is the email with a sign-in code.
func SignInCode(to, language, code string) Message {
	if lang(language) == "fr" {
		return Message{To: to, Subject: "Votre code de connexion : " + code, Body: fmt.Sprintf(
			"Bonjour,\n\nVotre code pour vous connecter à Farm Register : %s\n\nIl est valable 15 minutes. Si vous n'avez rien demandé, ignorez ce message.\n", code)}
	}
	return Message{To: to, Subject: "Your sign-in code: " + code, Body: fmt.Sprintf(
		"Hello,\n\nYour code to sign in to Farm Register: %s\n\nIt is valid for 15 minutes. If you didn't ask for it, ignore this email.\n", code)}
}

// Invitation is the email inviting someone to a farm.
func Invitation(to, language, farmName, inviter, token, publicURL string) Message {
	link := ""
	if publicURL != "" {
		link = publicURL + "/join?token=" + url.QueryEscape(token)
	}
	if lang(language) == "fr" {
		body := fmt.Sprintf("Bonjour,\n\n%s vous invite à rejoindre l'élevage « %s » sur Farm Register.\n\n", inviter, farmName)
		if link != "" {
			body += "Pour accepter : " + link + "\n\nOu, dans l'application, "
		} else {
			body += "Dans l'application, "
		}
		body += "choisissez « Rejoindre un élevage » et saisissez ce code d'invitation :\n" + token + "\n\nL'invitation expire dans quelques jours.\n"
		return Message{To: to, Subject: "Invitation à rejoindre « " + farmName + " »", Body: body}
	}
	body := fmt.Sprintf("Hello,\n\n%s invites you to join the farm \"%s\" on Farm Register.\n\n", inviter, farmName)
	if link != "" {
		body += "To accept: " + link + "\n\nOr, in the app, "
	} else {
		body += "In the app, "
	}
	body += "choose \"Join a farm\" and enter this invitation code:\n" + token + "\n\nThe invitation expires in a few days.\n"
	return Message{To: to, Subject: "Invitation to join \"" + farmName + "\"", Body: body}
}

// --- Senders --------------------------------------------------------------------

// SMTP sends through an SMTP server: smtp:// with STARTTLS, or smtps:// with implicit TLS.
type SMTP struct {
	URL  *url.URL
	From string
}

func NewSMTP(rawURL, from string) (*SMTP, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, err
	}
	return &SMTP{URL: u, From: from}, nil
}

func (s *SMTP) Enabled() bool { return true }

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
		return err
	}
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	c, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer c.Close()
	if s.URL.Scheme == "smtp" {
		// Sign-in codes must not cross the network in clear: STARTTLS is required, except to a
		// mail server on this machine (a local relay, or a test catcher).
		if ok, _ := c.Extension("STARTTLS"); ok {
			if err := c.StartTLS(&tls.Config{ServerName: host}); err != nil {
				return err
			}
		} else if !isLocal(host) {
			return errors.New("the SMTP server doesn't offer STARTTLS; use smtps:// or a server that does")
		}
	}
	if s.URL.User != nil {
		password, _ := s.URL.User.Password()
		if err := c.Auth(smtp.PlainAuth("", s.URL.User.Username(), password, host)); err != nil {
			return err
		}
	}
	if err := c.Mail(s.From); err != nil {
		return err
	}
	if err := c.Rcpt(m.To); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	headers := []string{
		"From: " + s.From,
		"To: " + m.To,
		"Subject: " + mime.QEncoding.Encode("utf-8", m.Subject),
		"Date: " + time.Now().Format(time.RFC1123Z),
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=utf-8",
		"Content-Transfer-Encoding: 8bit",
	}
	body := strings.ReplaceAll(m.Body, "\n", "\r\n")
	if _, err := w.Write([]byte(strings.Join(headers, "\r\n") + "\r\n\r\n" + body)); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return c.Quit()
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
