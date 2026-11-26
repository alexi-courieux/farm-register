// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package web serves the web app (the PWA) from the binary. The release build copies the app's
// build output (app/dist) into dist/ before compiling (deploy/Dockerfile); a plain `go build`
// serves a short notice instead.
package web

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var dist embed.FS

// Handler serves the app's files, and index.html for the app's own routes.
func Handler() http.Handler {
	root, _ := fs.Sub(dist, "dist")
	if _, err := fs.Stat(root, "index.html"); err != nil {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = w.Write([]byte("Farm Register server. The web app isn't built into this binary (see deploy/Dockerfile).\n"))
		})
	}
	files := http.FileServerFS(root)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		if _, err := fs.Stat(root, name); err != nil {
			// An app route (/animals/...): the app's router handles it.
			r = r.Clone(r.Context())
			r.URL.Path = "/"
			name = "index.html"
		}
		h := w.Header()
		// The app is never framed by another site (clickjacking), and frames nothing but its own
		// sandboxed plugin pages (srcdoc), which therefore can't navigate away (ADR 0003).
		h.Set("Content-Security-Policy", "frame-ancestors 'none'; frame-src 'none'; worker-src 'self'; object-src 'none'; base-uri 'self'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		if name == "index.html" || name == "sw.js" || strings.HasSuffix(name, ".webmanifest") {
			w.Header().Set("Cache-Control", "no-cache")
		} else if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		files.ServeHTTP(w, r)
	})
}
