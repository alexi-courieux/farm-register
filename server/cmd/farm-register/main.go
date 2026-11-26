// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Command farm-register is the sync server and web app of Farm Register, for the SaaS and for
// self-hosted farms alike. Settings come from FARM_* environment variables (internal/config).
//
//	farm-register            migrate the database, then serve
//	farm-register migrate    only migrate the database
//	farm-register version
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/alexi-courieux/farm-register/server/internal/api"
	"github.com/alexi-courieux/farm-register/server/internal/config"
	"github.com/alexi-courieux/farm-register/server/internal/mail"
	"github.com/alexi-courieux/farm-register/server/internal/storage"
	"github.com/alexi-courieux/farm-register/server/internal/store"
	"github.com/alexi-courieux/farm-register/server/internal/web"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(log, os.Args[1:]); err != nil {
		log.Error("farm-register stopped", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger, args []string) error {
	if len(args) > 0 && args[0] == "version" {
		fmt.Println(api.Version)
		return nil
	}
	cfg, err := config.FromEnv()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	st, err := store.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer st.Close()
	if err := st.Migrate(ctx); err != nil {
		return fmt.Errorf("migrating the database: %w", err)
	}
	if len(args) > 0 && args[0] == "migrate" {
		log.Info("database is up to date")
		return nil
	}
	if len(args) > 0 {
		return fmt.Errorf("unknown command %q (use migrate or version)", args[0])
	}

	var mailer mail.Mailer = mail.None{}
	switch {
	case cfg.SMTPURL != "":
		if mailer, err = mail.NewSMTP(cfg.SMTPURL, cfg.MailFrom); err != nil {
			return err
		}
	case cfg.DevMailLog:
		log.Warn("FARM_DEV_MAIL_LOG is on: emails, sign-in codes included, go to this log instead of being sent")
		mailer = mail.Log{Logger: log}
	default:
		log.Warn("no FARM_SMTP_URL: this server can't send sign-in codes")
	}
	if err := os.MkdirAll(cfg.DataDir, 0o750); err != nil {
		return err
	}
	srv, err := api.New(api.Options{Config: cfg, Store: st, Mailer: mailer, Storage: storage.Disk{Dir: cfg.DataDir + "/attachments"}, Logger: log})
	if err != nil {
		return err
	}
	httpServer := &http.Server{
		Addr:              cfg.Listen,
		Handler:           srv.Handler(web.Handler()),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       5 * time.Minute,
		WriteTimeout:      5 * time.Minute,
		IdleTimeout:       2 * time.Minute,
	}
	errs := make(chan error, 1)
	go func() {
		log.Info("listening", "addr", cfg.Listen, "version", api.Version, "signup", cfg.Signup)
		errs <- httpServer.ListenAndServe()
	}()
	select {
	case err := <-errs:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdown); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	log.Info("stopped")
	return nil
}
