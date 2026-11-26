// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package store

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Raw access for the tenant-isolation tests only (this file is compiled into tests, not the server).

func (f F) RawQueryRowForTest(ctx context.Context, sql string, args ...any) pgx.Row {
	return f.tx.QueryRow(ctx, sql, args...)
}

func (f F) RawExecForTest(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	return f.tx.Exec(ctx, sql, args...)
}
