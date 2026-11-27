// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package storage

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

// S3 stores files in an S3-compatible bucket (AWS, Scaleway, OVH, MinIO, Garage...) under
// <farm id>/<attachment id>-<sha256>, like Disk. Only three calls are needed (HEAD, PUT, GET),
// so requests are signed here (AWS Signature Version 4) instead of pulling in an SDK.
type S3 struct {
	// Endpoint is the service URL, e.g. https://s3.fr-par.scw.cloud.
	Endpoint string
	Region   string
	Bucket   string
	// AccessKey and SecretKey are the bucket credentials. Never logged.
	AccessKey string
	SecretKey string
	// PathStyle puts the bucket in the path (MinIO, most self-hosted services) instead of the host name.
	PathStyle bool
	Client    *http.Client
	// Now replaces the clock in tests.
	Now func() time.Time
}

const emptySHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

func (s S3) objectURL(key string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimRight(s.Endpoint, "/"))
	if err != nil || u.Host == "" {
		return nil, fmt.Errorf("storage: bad S3 endpoint")
	}
	if s.PathStyle {
		u.Path = "/" + s.Bucket + "/" + key
	} else {
		u.Host = s.Bucket + "." + u.Host
		u.Path = "/" + key
	}
	if key == "" {
		u.Path = strings.TrimSuffix(u.Path, "/")
		if u.Path == "" {
			u.Path = "/"
		}
	}
	return u, nil
}

func objectKey(farmID, id uuid.UUID, sha256 string) string {
	return farmID.String() + "/" + id.String() + "-" + sha256
}

func hmacSHA256(key []byte, data string) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(data))
	return h.Sum(nil)
}

// sign adds AWS Signature Version 4 headers. payloadHash is the hex SHA-256 of the body: S3
// checks it, so a file damaged on the way is refused.
func (s S3) sign(req *http.Request, payloadHash string) {
	now := time.Now
	if s.Now != nil {
		now = s.Now
	}
	t := now().UTC()
	amzDate := t.Format("20060102T150405Z")
	day := t.Format("20060102")
	req.Header.Set("X-Amz-Date", amzDate)
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)

	headers := map[string]string{"host": req.URL.Host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate}
	names := []string{"host", "x-amz-content-sha256", "x-amz-date"}
	if ct := req.Header.Get("Content-Type"); ct != "" {
		headers["content-type"] = ct
		names = []string{"content-type", "host", "x-amz-content-sha256", "x-amz-date"}
	}
	var canonicalHeaders strings.Builder
	for _, n := range names {
		canonicalHeaders.WriteString(n + ":" + strings.TrimSpace(headers[n]) + "\n")
	}
	signed := strings.Join(names, ";")
	path := req.URL.EscapedPath()
	if path == "" {
		path = "/"
	}
	canonical := strings.Join([]string{req.Method, path, req.URL.RawQuery, canonicalHeaders.String(), signed, payloadHash}, "\n")
	scope := day + "/" + s.Region + "/s3/aws4_request"
	sum := sha256.Sum256([]byte(canonical))
	toSign := "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + hex.EncodeToString(sum[:])
	key := hmacSHA256([]byte("AWS4"+s.SecretKey), day)
	key = hmacSHA256(key, s.Region)
	key = hmacSHA256(key, "s3")
	key = hmacSHA256(key, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(key, toSign))
	req.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+s.AccessKey+"/"+scope+", SignedHeaders="+signed+", Signature="+signature)
}

func (s S3) client() *http.Client {
	if s.Client != nil {
		return s.Client
	}
	return &http.Client{Timeout: 5 * time.Minute}
}

func (s S3) do(ctx context.Context, method, key string, body io.Reader, size int64, payloadHash string) (*http.Response, error) {
	u, err := s.objectURL(key)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, u.String(), body)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.ContentLength = size
		req.Header.Set("Content-Length", strconv.FormatInt(size, 10))
	}
	s.sign(req, payloadHash)
	return s.client().Do(req)
}

// s3Error reads an error answer without echoing it (it may name the bucket or key).
func s3Error(op string, res *http.Response) error {
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
	return fmt.Errorf("storage: S3 %s answered %d", op, res.StatusCode)
}

// Check reaches the bucket (at start-up, so a wrong setting shows at once).
func (s S3) Check(ctx context.Context) error {
	res, err := s.do(ctx, http.MethodHead, "", nil, 0, emptySHA256)
	if err != nil {
		return fmt.Errorf("storage: S3 bucket unreachable: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return s3Error("bucket check", res)
	}
	return nil
}

func (s S3) Put(ctx context.Context, farmID, id uuid.UUID, sha256 string, r io.Reader, size int64) error {
	key := objectKey(farmID, id, sha256)
	head, err := s.do(ctx, http.MethodHead, key, nil, 0, emptySHA256)
	if err != nil {
		return err
	}
	head.Body.Close()
	if head.StatusCode == http.StatusOK {
		// Same name means same bytes.
		return nil
	}
	res, err := s.do(ctx, http.MethodPut, key, r, size, sha256)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return s3Error("upload", res)
	}
	return nil
}

func (s S3) Open(ctx context.Context, farmID, id uuid.UUID, sha256 string) (io.ReadCloser, error) {
	res, err := s.do(ctx, http.MethodGet, objectKey(farmID, id, sha256), nil, 0, emptySHA256)
	if err != nil {
		return nil, err
	}
	if res.StatusCode == http.StatusNotFound {
		res.Body.Close()
		return nil, ErrNotFound
	}
	if res.StatusCode != http.StatusOK {
		defer res.Body.Close()
		return nil, s3Error("download", res)
	}
	return res.Body, nil
}

func (s S3) Delete(ctx context.Context, farmID, id uuid.UUID, sha256 string) error {
	res, err := s.do(ctx, http.MethodDelete, objectKey(farmID, id, sha256), nil, 0, emptySHA256)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusNoContent && res.StatusCode != http.StatusOK && res.StatusCode != http.StatusNotFound {
		return s3Error("delete", res)
	}
	return nil
}

// CreateBucket makes the bucket (tests and first-time setup on MinIO; managed services have their own console).
func (s S3) CreateBucket(ctx context.Context) error {
	res, err := s.do(ctx, http.MethodPut, "", http.NoBody, 0, emptySHA256)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusConflict {
		return s3Error("bucket creation", res)
	}
	return nil
}

var _ Storage = S3{}
