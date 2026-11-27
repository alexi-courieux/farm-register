// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package storage_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"

	"github.com/alexi-courieux/farm-register/server/internal/storage"
)

// s3Image is an S3-compatible server (RustFS, Apache-2.0) for the tests, pinned by digest.
const s3Image = "rustfs/rustfs@sha256:69bd3c4d8d79b74723bfd68c9fbd9085155d4d4b44a5a136d87502f3075cc68c"

// s3ForTest starts an S3-compatible server in Docker, or uses FARM_TEST_S3_ENDPOINT (with
// FARM_TEST_S3_ACCESS_KEY and FARM_TEST_S3_SECRET_KEY), or skips the test.
func s3ForTest(t *testing.T) storage.S3 {
	t.Helper()
	s := storage.S3{Region: "us-east-1", Bucket: "farm-test-" + uuid.NewString()[:8], PathStyle: true}
	if e := os.Getenv("FARM_TEST_S3_ENDPOINT"); e != "" {
		s.Endpoint, s.AccessKey, s.SecretKey = e, os.Getenv("FARM_TEST_S3_ACCESS_KEY"), os.Getenv("FARM_TEST_S3_SECRET_KEY")
	} else {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		var c testcontainers.Container
		var err error
		func() {
			// testcontainers panics in some set-ups without Docker; turn that into a skip too.
			defer func() {
				if r := recover(); r != nil {
					err = errors.New("no Docker")
				}
			}()
			c, err = testcontainers.Run(ctx, s3Image,
				testcontainers.WithEnv(map[string]string{"RUSTFS_ACCESS_KEY": "farmtest", "RUSTFS_SECRET_KEY": "farmtest-secret"}),
				testcontainers.WithExposedPorts("9000/tcp"),
				testcontainers.WithWaitStrategy(wait.ForListeningPort("9000/tcp").WithStartupTimeout(time.Minute)))
		}()
		if err != nil {
			t.Skipf("no S3 server for storage tests (start Docker, or set FARM_TEST_S3_ENDPOINT): %v", err)
		}
		t.Cleanup(func() { _ = c.Terminate(context.Background()) })
		endpoint, err := c.PortEndpoint(ctx, "9000/tcp", "http")
		if err != nil {
			t.Fatal(err)
		}
		s.Endpoint, s.AccessKey, s.SecretKey = endpoint, "farmtest", "farmtest-secret"
	}
	ctx := context.Background()
	var err error
	for range 50 {
		if err = s.CreateBucket(ctx); err == nil {
			return s
		}
		time.Sleep(200 * time.Millisecond)
	}
	t.Fatalf("creating the bucket: %v", err)
	return s
}

func digest(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func TestS3StoresAndReadsFiles(t *testing.T) {
	s := s3ForTest(t)
	ctx := context.Background()
	if err := s.Check(ctx); err != nil {
		t.Fatalf("check: %v", err)
	}
	farm, id := uuid.New(), uuid.New()
	data := []byte("a photographed prescription")
	sum := digest(data)
	if err := s.Put(ctx, farm, id, sum, bytes.NewReader(data), int64(len(data))); err != nil {
		t.Fatalf("put: %v", err)
	}
	// Again: already there, nothing to do.
	if err := s.Put(ctx, farm, id, sum, bytes.NewReader(data), int64(len(data))); err != nil {
		t.Fatalf("put again: %v", err)
	}
	r, err := s.Open(ctx, farm, id, sum)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	got, _ := io.ReadAll(r)
	r.Close()
	if !bytes.Equal(got, data) {
		t.Errorf("read %q", got)
	}
	if _, err := s.Open(ctx, farm, uuid.New(), sum); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("missing file: %v", err)
	}

	// S3 checks the content hash: bytes that don't match their digest are refused.
	if err := s.Put(ctx, farm, uuid.New(), digest([]byte("other")), bytes.NewReader(data), int64(len(data))); err == nil {
		t.Error("a file with the wrong digest was stored")
	}

	// Deleted (its farm was removed), twice without error.
	for range 2 {
		if err := s.Delete(ctx, farm, id, sum); err != nil {
			t.Fatalf("delete: %v", err)
		}
	}
	if _, err := s.Open(ctx, farm, id, sum); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("deleted file: %v", err)
	}

	// Wrong credentials are refused at start-up.
	bad := s
	bad.SecretKey = "wrong"
	if err := bad.Check(ctx); err == nil {
		t.Error("check with a wrong secret passed")
	}
}
