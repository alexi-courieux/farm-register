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

// DeviceSignedOut tells a person that one of their devices was signed out from another one.
func DeviceSignedOut(to, language, device, from string) Message {
	if lang(language) == "fr" {
		return Message{To: to, Subject: "Un appareil a été déconnecté de votre compte", Body: fmt.Sprintf(
			"Bonjour,\n\nL'appareil « %s » a été déconnecté de votre compte Farm Register depuis « %s ». À sa prochaine connexion, il supprimera les élevages qu'il avait par ce compte.\n\nSi ce n'est pas vous, connectez-vous sur un autre appareil, déconnectez les appareils que vous ne reconnaissez pas, et prévenez l'exploitant de vos élevages.\n", device, from)}
	}
	return Message{To: to, Subject: "A device was signed out of your account", Body: fmt.Sprintf(
		"Hello,\n\nThe device %q was signed out of your Farm Register account from %q. When it next connects, it will delete the farms it held through this account.\n\nIf this wasn't you, sign in on another device, sign out the devices you don't recognise, and tell the owners of your farms.\n", device, from)}
}

// Invitation is the email inviting someone to a farm.
func Invitation(to, language, farmName, inviter, token, publicURL string) Message {
	link := ""
	if publicURL != "" {
		// In the fragment: browsers never send it, so it stays out of proxy and server logs.
		link = publicURL + "/join#token=" + url.QueryEscape(token)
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
	URL *url.URL
	// From is the sender, "Name <address>" or a bare address.
	From *netmail.Address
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
		} else if !isLocal(host) {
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
	headers := []string{
		"From: " + s.From.String(),
		"To: " + m.To,
		"Subject: " + mime.QEncoding.Encode("utf-8", m.Subject),
		"Date: " + time.Now().Format(time.RFC1123Z),
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=utf-8",
		"Content-Transfer-Encoding: 8bit",
	}
	body := strings.ReplaceAll(m.Body, "\n", "\r\n")
	if _, err := w.Write([]byte(strings.Join(headers, "\r\n") + "\r\n\r\n" + body)); err != nil {
		return step("data", err)
	}
	if err := w.Close(); err != nil {
		return step("data", err)
	}
	return c.Quit()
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
