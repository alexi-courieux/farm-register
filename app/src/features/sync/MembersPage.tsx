// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The people of a farm on a server (members.manage): invite by email or link, change a role or
 * an end date (a vet for a visit), remove, and shut out a lost phone. Needs the connection.
 */
import { ROLES } from '@farm-register/core';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ConfirmDialog';
import { ActionFeedback, useAction } from '@/components/ActionFeedback';
import { Field, FormActions, NativeSelect, Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { FarmDevice, Invitation, MembershipPeriod } from '@/data/api';
import { useCan, useFarm } from '@/data/farm-context';
import { useFarms, useSyncEngine } from '@/data/sync-context';
import { useApiErrorText } from './SignInForm';
import { useCurrentAccount } from './SyncSection';

/** The end of a day typed in a date field, as an ISO date-time (access ends at that day's midnight, local time). */
const endOfDay = (date: string) => (date ? new Date(`${date}T23:59:59`).toISOString() : undefined);
const dayOf = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('sv') : '');

interface Member {
  userId: string;
  name: string;
  email: string;
  current: MembershipPeriod;
  active: boolean;
}

function currentMembers(periods: readonly MembershipPeriod[], now = Date.now()): Member[] {
  const byUser = new Map<string, MembershipPeriod[]>();
  for (const p of periods) byUser.set(p.user_id, [...(byUser.get(p.user_id) ?? []), p]);
  const out: Member[] = [];
  for (const [userId, list] of byUser) {
    const current = list.at(-1) as MembershipPeriod;
    if (current.revoked_at) continue;
    const active = (!current.valid_from || Date.parse(current.valid_from) <= now) && (!current.valid_until || Date.parse(current.valid_until) > now);
    out.push({ userId, name: current.display_name || current.email, email: current.email, current, active });
  }
  return out;
}

export function MembersPage() {
  const { t, i18n } = useTranslation();
  const [confirm, confirmDialog] = useConfirm();
  const sync = useSyncEngine();
  const account = useCurrentAccount();
  const errorText = useApiErrorText();
  const can = useCan();
  const { farm, syncServer } = useFarm();
  const [periods, setPeriods] = useState<MembershipPeriod[]>();
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [devices, setDevices] = useState<FarmDevice[]>([]);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string; section: 'people' | 'invite' | 'devices' }>();
  const copied = useAction();
  const [busy, setBusy] = useState(false);
  const { device } = useFarms();
  const showDate = (iso?: string) => (iso ? new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium' }).format(new Date(iso)) : '');
  const [invite, setInvite] = useState({ email: '', role: 'employee', until: '' });
  const [link, setLink] = useState<{ token: string; url: string }>();
  const [version, setVersion] = useState(0);
  const token = account?.token;
  const farmId = farm?.id ?? '';

  useEffect(() => {
    if (!token || !syncServer || !farmId) return;
    const api = sync.api(syncServer, token);
    let gone = false;
    Promise.all([api.members(farmId), api.invitations(farmId), api.devices(farmId)])
      .then(([p, i, d]) => {
        if (gone) return;
        setPeriods(p);
        setInvitations(i.filter((x) => !x.accepted_at && !x.revoked_at && Date.parse(x.expires_at) > Date.now()));
        setDevices(d);
      })
      .catch((err: unknown) => {
        if (!gone) setMessage({ tone: 'error', text: errorText(err), section: 'people' });
      });
    return () => {
      gone = true;
    };
    // `version` is bumped after each change, to load the lists again.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [sync, syncServer, token, farmId, version, errorText]);

  if (!syncServer) return <Notice>{t('members.notConnected')}</Notice>;
  if (!account || !can('members.manage')) return <Notice>{t('members.signInFirst')}</Notice>;
  const client = sync.api(syncServer, account.token);

  const act = async (section: 'people' | 'invite' | 'devices', fn: () => Promise<unknown>, success: string) => {
    if (busy) return;
    setMessage(undefined);
    setBusy(true);
    try {
      await fn();
      setMessage({ tone: 'success', text: success, section });
      setVersion((v) => v + 1);
    } catch (err) {
      setMessage({ tone: 'error', text: errorText(err), section });
    } finally {
      setBusy(false);
    }
  };
  const notice = (section: 'people' | 'invite' | 'devices') => (message?.section === section ? <Notice tone={message.tone}>{message.text}</Notice> : null);
  const share = async () => {
    if (!link) return;
    const text = t('members.shareText', { farm: farm?.name ?? '', url: link.url });
    try {
      if (navigator.share) await navigator.share({ text });
      else await navigator.clipboard.writeText(text);
    } catch {
      // Sharing cancelled.
    }
  };

  const sendInvite = async (e: FormEvent) => {
    e.preventDefault();
    const until = endOfDay(invite.until);
    await act('invite', async () => {
      const created = await client.invite(farmId, { role: invite.role, ...(invite.email.trim() ? { email: invite.email.trim() } : {}), ...(until ? { valid_until: until } : {}), language: i18n.resolvedLanguage === 'fr' ? 'fr' : 'en' });
      setLink({ token: created.token, url: `${syncServer}/join#token=${encodeURIComponent(created.token)}` });
      setInvite({ email: '', role: invite.role, until: '' });
    }, invite.email.trim() ? t('members.invitedByEmail', { email: invite.email.trim() }) : t('members.invited'));
  };

  const members = periods ? currentMembers(periods) : [];
  const deviceOwner = (userId: string) => members.find((m) => m.userId === userId)?.name ?? t('common.unknownUser');

  return (
    <div className="max-w-2xl space-y-4">
      {confirmDialog}
      <PageHeader title={t('members.title')} />
      <Notice>{t('members.needsNetwork')}</Notice>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-lg font-semibold">{t('members.people')}</h2>
        {notice('people')}
        {periods === undefined ? <p className="text-muted-foreground">{t('app.loading')}</p> : null}
        <ul className="divide-y">
          {members.map((m) => (
            <MemberRow key={m.userId} member={m} self={m.userId === account.user_id} busy={busy} onSave={(role, until) => act('people', () => client.setMember(farmId, m.userId, { role, ...(until ? { valid_until: until } : {}) }), t('common.saved'))} onRemove={() => act('people', () => client.removeMember(farmId, m.userId), t('members.removed', { name: m.name }))} />
          ))}
        </ul>
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-lg font-semibold">{t('members.invite')}</h2>
        {notice('invite')}
        <form onSubmit={sendInvite} className="space-y-3">
          <Field label={t('common.labelOptional', { label: t('sync.email') })} htmlFor="invite-email" help={t('members.emailHelp')}>
            <Input id="invite-email" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
          </Field>
          <Field label={t('users.role')} htmlFor="invite-role" help={t(`users.roleHelp.${invite.role}`)}>
            <NativeSelect id="invite-role" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`users.roles.${r}`)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t('common.labelOptional', { label: t('members.until') })} htmlFor="invite-until" help={t('members.untilHelp')}>
            <Input id="invite-until" type="date" value={invite.until} onChange={(e) => setInvite({ ...invite, until: e.target.value })} />
          </Field>
          <FormActions sticky={false}>
            <Button type="submit" size="lg" disabled={busy}>
              {invite.email.trim() ? t('members.sendInvitation') : t('members.makeLink')}
            </Button>
          </FormActions>
        </form>
        {link ? (
          <div className="space-y-2 rounded-xl border bg-secondary p-3">
            <p className="text-sm">{t('members.linkOnce')}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void share()}>
                {t('members.share')}
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  void copied.run(async () => {
                    if (!navigator.clipboard) throw new Error(t('members.copyUnavailable'));
                    await navigator.clipboard.writeText(link.url);
                    return t('members.copied');
                  })
                }
              >
                {t('members.copyLink')}
              </Button>
              <ActionFeedback action={copied} />
            </div>
            <span className="block font-mono text-xs break-all select-all">{link.url}</span>
          </div>
        ) : null}
        {invitations.length ? (
          <>
            <h3 className="font-medium">{t('members.pending')}</h3>
            <ul className="divide-y">
              {invitations.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="block">{inv.email || t('members.linkInvitation')}</span>
                    <span className="block text-sm text-muted-foreground">
                      {t('members.invitationLine', { role: t(`users.roles.${inv.role}`, { defaultValue: inv.role }), date: showDate(inv.expires_at) })}
                    </span>
                  </span>
                  <Button variant="outline" disabled={busy} onClick={() => void act('invite', () => client.withdrawInvitation(farmId, inv.id), t('members.withdrawn'))}>
                    {t('members.withdraw')}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-lg font-semibold">{t('members.devices')}</h2>
        <p className="text-sm text-muted-foreground">{t('members.devicesHelp')}</p>
        {notice('devices')}
        <ul className="divide-y">
          {devices
            .filter((d) => !d.revoked_at)
            .map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="block">{d.client_device_id === device.device_id ? t('members.thisDevice') : t('members.deviceOf', { device: d.name || d.platform || t('members.aDevice'), name: deviceOwner(d.user_id) })}</span>
                  <span className="block text-sm text-muted-foreground">{d.blocked ? t('members.blocked') : t('members.since', { date: showDate(d.created_at) })}</span>
                </span>
                {d.client_device_id === device.device_id ? null : (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={async () => {
                      if (d.blocked || (await confirm({ title: t('members.block'), text: t('members.blockConfirm'), action: t('members.block'), destructive: true }))) void act('devices', () => client.blockDevice(farmId, d.id, !d.blocked), d.blocked ? t('members.unblocked') : t('members.blockedDone'));
                    }}
                  >
                    {d.blocked ? t('members.unblock') : t('members.block')}
                  </Button>
                )}
              </li>
            ))}
        </ul>
      </section>
    </div>
  );
}

function MemberRow({ member, self, busy, onSave, onRemove }: { member: Member; self: boolean; busy: boolean; onSave: (role: string, until?: string) => Promise<void>; onRemove: () => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const [confirm, confirmDialog] = useConfirm();
  const showDate = (iso?: string) => (iso ? new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium' }).format(new Date(iso)) : '');
  const [role, setRole] = useState(member.current.role);
  const [until, setUntil] = useState(dayOf(member.current.valid_until));
  const changed = role !== member.current.role || until !== dayOf(member.current.valid_until);
  return (
    <li className="space-y-2 py-3">
      {confirmDialog}
      <div>
        <span className="block font-medium">
          {member.name}
          {self ? ` (${t('members.you')})` : ''}
        </span>
        <span className="block text-sm text-muted-foreground">
          {[member.email, member.active ? t(`users.roles.${member.current.role}`, { defaultValue: member.current.role }) : t('members.ended'), member.current.valid_until && member.active ? t('members.untilDate', { date: showDate(member.current.valid_until) }) : ''].filter(Boolean).join(' · ')}
        </span>
      </div>
      {!self ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className="block">{t('users.role')}</span>
            <NativeSelect value={role} onChange={(e) => setRole(e.target.value)} className="w-auto">
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`users.roles.${r}`)}
              </option>
            ))}
            </NativeSelect>
          </label>
          <label className="space-y-1 text-sm">
            <span className="block">{t('members.until')}</span>
            <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className="w-auto" />
          </label>
          <Button disabled={!changed || busy} onClick={() => void onSave(role, endOfDay(until))}>
            {t('common.save')}
          </Button>
          <Button
            variant="destructive-outline"
            disabled={busy}
            onClick={async () => {
              if (await confirm({ title: t('members.remove'), text: t('members.removeConfirm', { name: member.name }), action: t('members.remove'), destructive: true })) void onRemove();
            }}
          >
            {t('members.remove')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
