// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package store_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/alexi-courieux/farm-register/server/internal/store"
	"github.com/alexi-courieux/farm-register/server/internal/store/storetest"
)

func newFarm(t *testing.T, s *store.Store, email string) (store.User, store.Farm) {
	t.Helper()
	ctx := context.Background()
	var u store.User
	var f store.Farm
	err := s.Tx(ctx, func(q store.Q) error {
		var err error
		if u, err = q.CreateUser(ctx, email, ""); err != nil {
			return err
		}
		f, err = q.CreateFarm(ctx, uuid.Must(uuid.NewV7()), "Farm of "+email, u.ID)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return u, f
}

func appendOne(ctx context.Context, f store.F, author string) (int64, error) {
	seq, err := f.LockLog(ctx)
	if err != nil {
		return 0, err
	}
	id := uuid.Must(uuid.NewV7())
	body, _ := json.Marshal(map[string]any{"id": id.String(), "farm_id": f.FarmID.String(), "type": "core.note"})
	return seq + 1, f.AppendEvent(ctx, seq+1, store.NewEvent{ID: id, Type: "core.note", OccurredAt: time.Now(), Author: author, Body: body})
}

func TestTenantIsolation(t *testing.T) {
	s := storetest.New(t)
	ctx := context.Background()
	alice, farmA := newFarm(t, s, "alice@example.org")
	_, farmB := newFarm(t, s, "bob@example.org")

	if err := s.InFarm(ctx, farmB.ID, func(f store.F) error { _, err := appendOne(ctx, f, "bob"); return err }); err != nil {
		t.Fatal(err)
	}

	err := s.InFarm(ctx, farmA.ID, func(f store.F) error {
		// Row-level security hides farm B even from a query that forgets its farm filter.
		var n int
		if err := f.RawQueryRowForTest(ctx, "SELECT count(*) FROM events").Scan(&n); err != nil {
			return err
		}
		if n != 0 {
			t.Errorf("farm A sees %d events of farm B", n)
		}
		if err := f.RawQueryRowForTest(ctx, "SELECT count(*) FROM farms").Scan(&n); err != nil {
			return err
		}
		if n != 1 {
			t.Errorf("farm A sees %d farms", n)
		}
		if err := f.RawQueryRowForTest(ctx, "SELECT count(*) FROM users").Scan(&n); err != nil {
			return err
		}
		if n != 1 {
			t.Errorf("farm A sees %d people, want only its own", n)
		}
		members, err := f.Memberships(ctx)
		if err != nil {
			return err
		}
		if len(members) != 1 || members[0].UserID != alice.ID || members[0].Role != "owner" {
			t.Errorf("members of farm A: %+v", members)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	// Writing a row of another farm from inside farm A is refused by the database.
	err = s.InFarm(ctx, farmA.ID, func(f store.F) error {
		_, err := f.RawExecForTest(ctx, "INSERT INTO audit_log (farm_id, action) VALUES ($1, 'x')", farmB.ID)
		return err
	})
	if err == nil {
		t.Error("inserting into farm B from farm A should fail")
	}

	// Events can't be changed or deleted, even by mistake.
	for _, stmt := range []string{"UPDATE events SET author = 'x'", "DELETE FROM events"} {
		err = s.InFarm(ctx, farmB.ID, func(f store.F) error { _, err := f.RawExecForTest(ctx, stmt); return err })
		if err == nil {
			t.Errorf("%s should be refused", stmt)
		}
	}
}

func TestSequenceIsGaplessUnderConcurrentPushes(t *testing.T) {
	s := storetest.New(t)
	ctx := context.Background()
	_, farm := newFarm(t, s, "carol@example.org")

	const writers, each = 8, 10
	var wg sync.WaitGroup
	errs := make(chan error, writers)
	for w := range writers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range each {
				err := s.InFarm(ctx, farm.ID, func(f store.F) error { _, err := appendOne(ctx, f, fmt.Sprint("w", w)); return err })
				if err != nil {
					errs <- err
					return
				}
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}

	err := s.InFarm(ctx, farm.ID, func(f store.F) error {
		events, err := f.EventsSince(ctx, 0, 1000)
		if err != nil {
			return err
		}
		if len(events) != writers*each {
			t.Fatalf("got %d events", len(events))
		}
		for i, e := range events {
			if e.Seq != int64(i+1) {
				t.Fatalf("event %d has seq %d", i, e.Seq)
			}
		}
		page, err := f.EventsSince(ctx, 75, 3)
		if err != nil {
			return err
		}
		if len(page) != 3 || page[0].Seq != 76 {
			t.Errorf("page after 75: %+v", page)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestMembershipPeriods(t *testing.T) {
	s := storetest.New(t)
	ctx := context.Background()
	owner, farm := newFarm(t, s, "dan@example.org")
	var vet store.User
	if err := s.Tx(ctx, func(q store.Q) error {
		var err error
		vet, err = q.CreateUser(ctx, "vet@example.org", "Dr Vet")
		return err
	}); err != nil {
		t.Fatal(err)
	}
	t0 := time.Date(2025, 6, 1, 0, 0, 0, 0, time.UTC)
	week := t0.Add(7 * 24 * time.Hour)
	err := s.InFarm(ctx, farm.ID, func(f store.F) error {
		if _, err := f.AddMembership(ctx, store.Membership{UserID: vet.ID, Role: "vet", ValidFrom: &t0, ValidUntil: &week, InvitedBy: &owner.ID}); err != nil {
			return err
		}
		// Extended on day 3: the first period ends there and a longer one starts.
		day3 := t0.Add(3 * 24 * time.Hour)
		month := t0.Add(30 * 24 * time.Hour)
		if err := f.EndMembershipsAt(ctx, vet.ID, day3); err != nil {
			return err
		}
		if _, err := f.AddMembership(ctx, store.Membership{UserID: vet.ID, Role: "vet", ValidFrom: &day3, ValidUntil: &month, InvitedBy: &owner.ID}); err != nil {
			return err
		}
		periods, err := f.MembershipsOf(ctx, vet.ID)
		if err != nil {
			return err
		}
		if len(periods) != 2 || !periods[0].ValidUntil.Equal(day3) || periods[1].Email != "vet@example.org" {
			t.Errorf("periods: %+v", periods)
		}
		ok, err := f.RevokeMember(ctx, vet.ID, t0.Add(10*24*time.Hour))
		if err != nil || !ok {
			t.Errorf("revoke: %v %v", ok, err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	err = s.Tx(ctx, func(q store.Q) error {
		farms, err := q.FarmsOf(ctx, vet.ID, t0.Add(5*24*time.Hour))
		if err != nil {
			return err
		}
		if len(farms) != 0 {
			t.Errorf("a revoked vet still lists the farm: %+v", farms)
		}
		farms, err = q.FarmsOf(ctx, owner.ID, time.Now())
		if err != nil || len(farms) != 1 || farms[0].Membership.Role != "owner" {
			t.Errorf("owner's farms: %+v %v", farms, err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestCreateFarmTwice(t *testing.T) {
	s := storetest.New(t)
	ctx := context.Background()
	u, farm := newFarm(t, s, "erin@example.org")
	err := s.Tx(ctx, func(q store.Q) error { _, err := q.CreateFarm(ctx, farm.ID, "Again", u.ID); return err })
	if !errors.Is(err, store.ErrConflict) {
		t.Errorf("got %v, want ErrConflict", err)
	}
}
