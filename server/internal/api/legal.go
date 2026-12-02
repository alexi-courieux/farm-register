// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"bytes"
	"embed"
	"html/template"
	"net/http"
	"net/url"
	"strings"
)

// The public privacy policy and account deletion pages. App stores ask for a web address for each
// (Google Play: privacy policy, and a way to ask for deletion from outside the app). They name
// who runs this server, so they answer 404 until FARM_CONTACT_EMAIL (or FARM_ADMIN_EMAIL) is set.

//go:embed legal/*.html
var legalFS embed.FS

var legalPages = map[string]*template.Template{
	"privacy":        mustLegalPage("privacy.html"),
	"delete-account": mustLegalPage("delete-account.html"),
}

func mustLegalPage(file string) *template.Template {
	return template.Must(template.ParseFS(legalFS, "legal/layout.html", "legal/"+file)).Lookup("layout.html")
}

type legalData struct {
	Lang, Title, Operator, Contact string
	RemovedDays                    int
}

var legalTitles = map[string]map[string]string{
	"privacy":        {"en": "Privacy policy", "fr": "Politique de confidentialité"},
	"delete-account": {"en": "Delete my account", "fr": "Supprimer mon compte"},
}

func (s *Server) legalPage(name string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.cfg.ContactEmail == "" {
			http.NotFound(w, r)
			return
		}
		lang := "en"
		if q := r.URL.Query().Get("lang"); q == "fr" || q == "en" {
			lang = q
		} else if strings.HasPrefix(strings.ToLower(strings.TrimSpace(r.Header.Get("Accept-Language"))), "fr") {
			lang = "fr"
		}
		operator := s.cfg.OperatorName
		if operator == "" {
			if u, err := url.Parse(s.cfg.PublicURL); err == nil && u.Host != "" {
				operator = u.Host
			} else {
				operator = s.cfg.ContactEmail
			}
		}
		var buf bytes.Buffer
		data := legalData{Lang: lang, Title: legalTitles[name][lang], Operator: operator, Contact: s.cfg.ContactEmail, RemovedDays: s.cfg.RemovedFarmDays}
		if err := legalPages[name].Execute(&buf, data); err != nil {
			writeError(w, http.StatusInternalServerError, "internal", "Page unavailable")
			return
		}
		h := w.Header()
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cache-Control", "no-cache")
		_, _ = w.Write(buf.Bytes())
	}
}
