// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Command farm-register is the sync server and web app of Farm Register, for the SaaS and for
// self-hosted farms alike. Settings come from FARM_* environment variables (internal/config).
//
//	farm-register            migrate the database, then serve
//	farm-register migrate    only migrate the database
//	farm-register version
//	farm-register healthcheck   exit 0 if the local server answers /healthz (for Docker)
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/google/uuid"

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
	if len(args) > 0 && args[0] == "healthcheck" {
		return healthcheck()
	}
	cfg, err := config.FromEnv()
	if err != nil {
		return err
	}
	log = newLogger(cfg)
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
	if len(args) > 0 && args[0] != "farms" {
		return fmt.Errorf("unknown command %q (use migrate, version, healthcheck or farms)", args[0])
	}

	var mailer mail.Mailer = mail.None{}
	switch {
	case cfg.DevMailLog:
		log.Warn("FARM_DEV_MAIL_LOG is on: emails, sign-in codes included, go to this log instead of being sent")
		if cfg.SMTPURL != "" {
			log.Warn("FARM_SMTP_URL is ignored while FARM_DEV_MAIL_LOG is on: no email is sent")
		}
		mailer = mail.Log{Logger: log}
	case cfg.SMTPURL != "":
		s, err := mail.NewSMTP(cfg.SMTPURL, cfg.MailFrom)
		if err != nil {
			return err
		}
		if cfg.DevSMTPNoTLS {
			log.Warn("FARM_DEV_SMTP_NO_TLS is on: emails, sign-in codes included, may cross the network unencrypted")
			s.AllowPlain = true
		}
		mailer = s
	default:
		log.Warn("no FARM_SMTP_URL: this server can't send sign-in codes")
	}
	if err := os.MkdirAll(cfg.DataDir, 0o750); err != nil {
		return err
	}
	var files storage.Storage = storage.Disk{Dir: cfg.DataDir + "/attachments"}
	if cfg.S3.Bucket != "" {
		s3 := storage.S3{Endpoint: cfg.S3.Endpoint, Region: cfg.S3.Region, Bucket: cfg.S3.Bucket, AccessKey: cfg.S3.AccessKey, SecretKey: cfg.S3.SecretKey, PathStyle: cfg.S3.PathStyle}
		checkCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		err := s3.Check(checkCtx)
		cancel()
		if err != nil {
			return err
		}
		files = s3
		log.Info("attachments are stored in S3", "bucket", cfg.S3.Bucket)
	}
	srv, err := api.New(api.Options{Config: cfg, Store: st, Mailer: mailer, Storage: files, Logger: log})
	if err != nil {
		return err
	}
	if len(args) > 0 && args[0] == "farms" {
		return farmsCommand(ctx, st, srv, args[1:])
	}

	// Farms removed by their owner are erased once their retention has ended (hourly check).
	go func() {
		tick := time.NewTicker(time.Hour)
		defer tick.Stop()
		for {
			if n, err := srv.PurgeDue(ctx); err != nil {
				log.Error("purging removed farms failed", "err", err)
			} else if n > 0 {
				log.Info("removed farms purged", "count", n)
			}
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
		}
	}()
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

// newLogger writes to stdout at the configured level and format (FARM_LOG_LEVEL, FARM_LOG_FORMAT).
func newLogger(cfg config.Config) *slog.Logger {
	opts := &slog.HandlerOptions{Level: cfg.LogLevel}
	if cfg.LogFormat == "text" {
		return slog.New(slog.NewTextHandler(os.Stdout, opts))
	}
	return slog.New(slog.NewJSONHandler(os.Stdout, opts))
}

// healthcheck asks the server on FARM_LISTEN's port for /healthz. The image has no shell or curl.
func healthcheck() error {
	listen := os.Getenv("FARM_LISTEN")
	if listen == "" {
		listen = ":8080"
	}
	_, port, err := net.SplitHostPort(listen)
	if err != nil {
		return err
	}
	client := http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("healthz answered %d", res.StatusCode)
	}
	return nil
}

// farmsCommand is support's tool for farms their owner removed (docs/operations/removed-farms.md):
//
//	farm-register farms removed         list them, with who removed them and when they'll be erased
//	farm-register farms restore <id>    put one back as it was (a mistake)
//	farm-register farms purge <id>      erase one now, files included (an erasure request)
func farmsCommand(ctx context.Context, st *store.Store, srv *api.Server, args []string) error {
	usage := errors.New("use: farm-register farms removed | restore <farm id> | purge <farm id>")
	if len(args) == 0 {
		return usage
	}
	switch args[0] {
	case "removed":
		var farms []store.RemovedFarm
		if err := st.Tx(ctx, func(q store.Q) error {
			var err error
			farms, err = q.RemovedFarms(ctx)
			return err
		}); err != nil {
			return err
		}
		if len(farms) == 0 {
			fmt.Println("No removed farm is kept.")
			return nil
		}
		fmt.Printf("%-36s  %-20s  %-30s  %-20s  %-20s  %s\n", "FARM ID", "NAME", "REMOVED BY", "REMOVED AT", "ERASED AFTER", "ENTRIES")
		for _, f := range farms {
			fmt.Printf("%-36s  %-20.20s  %-30.30s  %-20s  %-20s  %d\n", f.ID, f.Name, f.RemovedBy, f.RemovedAt.UTC().Format("2006-01-02 15:04"), f.PurgeAfter.UTC().Format("2006-01-02 15:04"), f.Events)
		}
		return nil
	case "restore", "purge":
		if len(args) != 2 {
			return usage
		}
		id, err := uuid.Parse(args[1])
		if err != nil {
			return fmt.Errorf("not a farm id: %s", args[1])
		}
		if args[0] == "restore" {
			err = st.Tx(ctx, func(q store.Q) error { return q.RestoreFarm(ctx, id) })
		} else {
			err = srv.PurgeFarm(ctx, id)
		}
		if errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("no removed farm %s (see: farm-register farms removed)", id)
		}
		if err != nil {
			return err
		}
		if args[0] == "restore" {
			fmt.Println("Restored. Its owner opens it again from the app (Join a farm, then \"I already belong to a farm\").")
		} else {
			fmt.Println("Erased, files included.")
		}
		return nil
	}
	return usage
}
