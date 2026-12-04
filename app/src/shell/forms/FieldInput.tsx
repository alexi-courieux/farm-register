// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Renders one payload field from its JSON Schema and UI hints. */
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ChoiceButtons, Field, NativeSelect, Notice } from '@/components/form';
import { SuggestInput } from '@/components/suggest-input';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useEffectiveEvents, useFarm } from '@/data/farm-context';
import { addDays } from '@/data/time';
import { useLabels } from '@/lib/labels';
import { SUGGEST_FROM_PAST } from './core-ui';
import { mergeNames, pastValues } from './past-entries';
import { WithNewGroup, WithNewParty, WithNewPrescription } from './CreateNew';
import { AnimalSelect, GroupSelect, PartySelect, PrescriptionSelect } from './pickers';
import { resolve, type FormField, type FormValue, type FormValues } from './schema';
import { moduleKind, moduleSubject, moduleSubjects, recordValues, usableLots } from '@/data/module-subjects';
import { today } from '@/data/time';
import { moduleNamespace } from '@/i18n/modules';
import { allLots } from '@/data/module-subjects';

interface Props {
  eventType: string;
  field: FormField;
  value: FormValue;
  onChange: (value: FormValue) => void;
  error?: string;
  /** The error inside a list row, by its path below this field (`0/product_name`). */
  nestedError?: (path: string) => string | undefined;
  /** Enum values the current person may not use (e.g. "sale" for an employee). */
  hiddenValues?: readonly string[];
  /** The whole form, for fields that depend on another (breed on species). */
  values?: FormValues;
  /** The event's date (YYYY-MM-DD), for `daysAfter` fields. */
  eventDate?: string;
  /**
   * The form is itself in a "New" dialog: no "New" beside its pickers, to keep dialogs from
   * piling up, except for contacts (only the right roles are offered: with no vet yet, a
   * prescription would be stuck).
   */
  noCreate?: boolean;
  /** The form's animals, for what is created from it (a prescription for the treated animals). */
  animalIds?: string[];
  /** The entry's subject of a module kind (a product), for `suggestFrom` and `lot`. */
  moduleSubjectId?: string;
  /** The unit that subject's quantities are in, as shown ("mL"): for a `<field>_unit` label. */
  unit?: string;
}

export function FieldInput({ eventType, field, value, onChange, error, nestedError, hiddenValues = [], values = {}, eventDate, noCreate = false, animalIds, moduleSubjectId, unit }: Props) {
  const { t } = useTranslation();
  const labels = useLabels();
  const { registry, projection, users, currentUser } = useFarm();
  const effective = useEffectiveEvents();
  const id = useId();
  const { schema, ui, name } = field;
  // A medicine's name, a vet's: what was typed before, offered as the farmer types. A lot number: the product's lots.
  const suggest = SUGGEST_FROM_PAST.has(field.name);
  const moduleId = eventType.split('.')[0] ?? '';
  const suggestions = useMemo(
    () => {
      if (ui.suggestFrom && moduleSubjectId) return recordValues(projection, moduleId, ui.suggestFrom.record, ui.suggestFrom.field, moduleSubjectId);
      if (!suggest) return [];
      const past = pastValues(effective, field.name);
      // A person's name: whoever is recording, what was typed before, then the farm's other people and its vets.
      const vets = [...(projection?.subjects.values() ?? [])].flatMap((s) => (s.kind === 'party' && s.roles.includes('vet') ? [s.name] : []));
      if (field.name === 'administered_by') return mergeNames(currentUser ? [currentUser.name] : [], past, users.filter((u) => !u.disabled_at).map((u) => u.name), vets);
      if (field.name === 'prescriber_name') return mergeNames(past, vets);
      return past;
    },
    [suggest, effective, field.name, ui.suggestFrom, moduleSubjectId, projection, moduleId, users, currentUser],
  );
  // With the unit when the module says how ("Quantity (mL)"), else the field's own label.
  const withUnit = unit && moduleId !== 'core' ? t(`field.${name}_unit`, { ns: moduleNamespace(moduleId), unit, defaultValue: '' }) : '';
  const label = withUnit || (ui.label ? labels.module(moduleId, ui.label) : labels.field(eventType, name));
  const str = typeof value === 'string' ? value : '';
  const set = (v: string) => onChange(v);

  let control;
  if (ui.widget === 'productRef') return <ProductRefInput eventType={eventType} id={id} label={label} value={value} onChange={onChange} error={error} eventDate={eventDate} values={values} animalCount={animalIds?.length ?? 0} />;
  if (ui.widget === 'lot') control = <LotInput id={id} moduleId={moduleId} subjectId={moduleSubjectId} value={str} onChange={set} unit={unit} />;
  if (ui.widget === 'animal') control = <AnimalSelect noCreate={noCreate} id={id} value={str} onChange={set} filter={{ includeExited: true }} />;
  else if (ui.widget === 'party') {
    const picker = <PartySelect id={id} value={str} onChange={set} roles={ui.partyRoles} />;
    control = <WithNewParty field={label} roles={ui.partyRoles} onCreated={set} picker={picker} />;
  } else if (ui.widget === 'group') {
    const picker = <GroupSelect id={id} value={str} onChange={set} />;
    control = noCreate ? picker : <WithNewGroup field={label} onCreated={set} picker={picker} />;
  } else if (ui.widget === 'prescription') {
    const picker = <PrescriptionSelect id={id} value={str} onChange={set} animalIds={animalIds} date={eventDate} />;
    control = noCreate ? picker : <WithNewPrescription onCreated={set} picker={picker} animalIds={animalIds} date={eventDate} />;
  }
  else if (ui.widget === 'species' || ui.widget === 'breed') {
    const species = typeof values['species'] === 'string' ? values['species'] : '';
    const options =
      ui.widget === 'species'
        ? (registry?.species ?? []).map((s) => ({ id: s.id, label: labels.species(s.id) }))
        : (registry?.species.find((s) => s.id === species)?.breeds ?? []).map((b) => ({ id: b.id, label: labels.breed(species, b.id) }));
    // Keep a value that isn't in the list (a breed recorded before, a disabled species) selectable.
    if (str && !options.some((o) => o.id === str)) options.push({ id: str, label: str });
    control = (
      <NativeSelect id={id} value={str} required={field.required} onChange={(e) => set(e.target.value)}>
        <option value="">{t('common.choose')}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    );
  }
  else if (ui.widget === 'toggle' && schema.enum) {
    return (
      <ChoiceButtons
        legend={label}
        options={schema.enum.filter((v) => !hiddenValues.includes(v) && !(name === 'sex' && v === 'unknown' && str !== 'unknown')).map((v) => ({ value: v, label: labels.enumValue(name, v, eventType) }))}
        value={str}
        onChange={set}
        required={field.required}
        error={error}
      />
    );
  } else if (ui.widget === 'daysAfter') {
    const days = str.trim() === '' ? undefined : Number(str.replace(',', '.'));
    const until = eventDate && days !== undefined && Number.isInteger(days) && days >= 0 ? addDays(eventDate, days) : undefined;
    return (
      <Field label={t(`fields.${name}_days`, { defaultValue: label })} htmlFor={id} error={error} help={until ? t('record.until', { date: labels.date(until) }) : undefined}>
        <Input id={id} type="text" inputMode="numeric" value={str} onChange={(e) => set(e.target.value)} />
      </Field>
    );
  } else if (schema.enum) {
    control = (
      <NativeSelect id={id} value={str} required={field.required} onChange={(e) => set(e.target.value)}>
        <option value="">{t('common.choose')}</option>
        {schema.enum
          .filter((v) => !hiddenValues.includes(v))
          .map((v) => (
            <option key={v} value={v}>
              {labels.enumValue(name, v, eventType)}
            </option>
          ))}
      </NativeSelect>
    );
  } else if (schema.type === 'array' && resolve(schema.items).enum) {
    const options = resolve(schema.items).enum ?? [];
    const selected = Array.isArray(value) ? (value as string[]) : [];
    return (
      <fieldset className="space-y-1">
        <legend className="mb-1 text-sm font-medium">{label}</legend>
        {options.map((v) => (
          <label key={v} className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 accent-primary" checked={selected.includes(v)} onChange={(e) => onChange(e.target.checked ? [...selected, v] : selected.filter((x) => x !== v))} />
            {labels.enumValue(name, v, eventType)}
          </label>
        ))}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </fieldset>
    );
  } else if (schema.type === 'array' && resolve(schema.items).type === 'object') {
    return <ObjectRows eventType={eventType} label={label} field={field} value={Array.isArray(value) ? (value as FormValues[]) : []} onChange={onChange} error={error} nestedError={nestedError} />;
  } else if (schema.type === 'boolean') {
    return (
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="size-5 accent-primary" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        {label}
      </label>
    );
  } else if (schema.format === 'date' || ui.widget === 'date') {
    control = <Input id={id} type="date" value={str} required={field.required} onChange={(e) => set(e.target.value)} />;
  } else if (schema.type === 'number' || schema.type === 'integer') {
    control = <Input id={id} type="text" inputMode={schema.type === 'integer' ? 'numeric' : 'decimal'} value={str} required={field.required} onChange={(e) => set(e.target.value)} />;
  } else if (ui.widget === 'textarea' || (schema.maxLength ?? 0) > 500) {
    control = <Textarea id={id} value={str} required={field.required} onChange={(e) => set(e.target.value)} rows={3} />;
  } else {
    control = suggestions.length ? (
      <SuggestInput id={id} type={schema.format === 'email' ? 'email' : 'text'} value={str} required={field.required} onChange={set} suggestions={suggestions} />
    ) : (
      <Input id={id} type={schema.format === 'email' ? 'email' : 'text'} value={str} required={field.required} onChange={(e) => set(e.target.value)} autoComplete="off" />
    );
  }

  // A core field's own explanation (strings `fieldHelp.<name>`), or the module's `help`. A treatment's length also says its last day.
  const days = Number(str.replace(',', '.'));
  const lastDay = name === 'duration_days' && eventDate && Number.isInteger(days) && days >= 1 ? t('record.lastDay', { date: labels.date(addDays(eventDate, days - 1)) }) : '';
  const fieldHelp = [ui.help ? labels.module(eventType.split('.')[0] ?? '', ui.help) : moduleId === 'core' ? t(`fieldHelp.${name}`, { defaultValue: '' }) : '', lastDay].filter(Boolean).join(' ') || undefined;

  return (
    <Field label={label} htmlFor={id} required={field.required} error={error} help={fieldHelp}>
      {control}
    </Field>
  );
}

/** Repeated sub-forms, e.g. the medicines of a prescription. */
function ObjectRows({ eventType, label, field, value, onChange, error, nestedError }: { eventType: string; label: string; field: FormField; value: FormValues[]; onChange: (v: FormValue) => void; error?: string; nestedError?: (path: string) => string | undefined }) {
  const { t } = useTranslation();
  const items = resolve(field.schema.items);
  const props = Object.entries(items.properties ?? {}).filter(([name]) => name !== 'id');
  const rows = value.length ? value : [{}];
  const update = (i: number, name: string, v: FormValue) => onChange(rows.map((r, j) => (j === i ? { ...r, [name]: v } : r)));
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{label}</legend>
      {rows.map((row, i) => (
        <div key={i} className="space-y-3 rounded-xl border bg-card p-3">
          {props.map(([name, node]) => (
            <FieldInput key={name} eventType={eventType} field={{ name, schema: resolve(node), ui: {}, required: (items.required ?? []).includes(name) }} value={row[name]} onChange={(v) => update(i, name, v)} error={nestedError?.(`${i}/${name}`)} />
          ))}
          {rows.length > 1 ? (
            <Button type="button" variant="ghost" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              {t('common.remove')}
            </Button>
          ) : null}
        </div>
      ))}
      <Button type="button" variant="outline" onClick={() => onChange([...rows, {}])}>
        {field.name === 'offspring' ? t('record.addOffspring') : t('common.add')}
      </Button>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </fieldset>
  );
}

/** A number typed in a form ("12,5"), 0 when it isn't one. */
const toNumber = (x: unknown): number => Number(String(x ?? '').replace(',', '.')) || 0;
/** A quantity as form text, to three decimals. */
const round = (x: number): string => String(Math.round(x * 1000) / 1000);

/**
 * The product a treatment or vaccination used, from stock (core `product_ref`): shown when an
 * enabled module keeps products (subjects of kind `item`). Picking one offers its lots with some
 * left and not past their date, soonest first, and gives the quantity in the product's unit.
 */
function ProductRefInput({ eventType, id, label, value, onChange, error, eventDate, values = {}, animalCount }: { eventType: string; id: string; label: string; value: FormValue; onChange: (v: FormValue) => void; error?: string; eventDate?: string; values?: FormValues; animalCount: number }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const { modules, projection } = useFarm();
  const kind = moduleKind(modules, 'item');
  if (!kind) return null;
  const v: FormValues = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const itemId = typeof v['item_id'] === 'string' ? v['item_id'] : '';
  const lot = typeof v['lot_number'] === 'string' ? v['lot_number'] : '';
  const items = moduleSubjects(projection, kind, { keep: itemId, ...(kind.def.categoriesFor?.[eventType] ? { categories: kind.def.categoriesFor[eventType] } : {}) });
  const item = itemId ? moduleSubject(projection, kind, itemId) : undefined;
  const lots = itemId ? usableLots(projection, kind, itemId, eventDate ?? today()) : [];
  const unitLabel = (u?: string) => (u ? labels.module(kind.moduleId, `enum.unit.${u}`) : '');
  const pick = (next: string) => {
    if (!next) return onChange(undefined);
    const picked = moduleSubject(projection, kind, next);
    const first = usableLots(projection, kind, next, eventDate ?? today())[0];
    // The dose in the product's unit, times the animals: a starting point, still to check.
    const dose = Number(String(values['dose'] ?? '').replace(',', '.'));
    const doseUnit = String(values['dose_unit'] ?? '').trim().toLowerCase();
    const sameUnit = !!picked?.unit && (doseUnit === picked.unit || doseUnit === unitLabel(picked.unit).toLowerCase());
    const total = sameUnit && dose > 0 ? String(Math.round(dose * Math.max(1, animalCount) * 1000) / 1000) : undefined;
    onChange({ item_id: next, ...(first?.number ? { lot_number: first.number } : {}), ...(picked?.unit ? { unit: picked.unit } : {}), ...(total ? { quantity: total } : {}) });
  };
  const name = typeof values['product_name'] === 'string' ? values['product_name'].trim() : '';
  const inStock = itemId ? allLots(projection, kind, itemId) : [];
  // One product from several lots (a bottle ran out): this entry's `quantity` is the first lot's share, `more` the others'.
  const more: FormValues[] = Array.isArray(v['more']) ? (v['more'] as FormValues[]) : [];
  const chosen = new Set([lot, ...more.map((m) => String(m['lot_number'] ?? ''))].filter(Boolean));
  const otherLots = lots.filter((l) => l.number && !chosen.has(l.number));
  const left = lot ? inStock.find((l) => l.number === lot)?.quantity : undefined;
  const asked = toNumber(v['quantity']);
  const short = more.length === 0 && left !== undefined && left > 0 && asked > left;
  const setMore = (next: FormValues[]) => {
    const { more: _dropped, ...rest } = v;
    onChange(next.length ? { ...rest, more: next } : rest);
  };
  const lotLabel = (l: { number?: string; quantity: number; expires?: string }) => [l.number, `${labels.number(l.quantity)} ${unitLabel(item?.unit)}`, l.expires ? t('record.useBy', { date: labels.date(l.expires) }) : ''].filter(Boolean).join(' · ');
  const total = Math.round((asked + more.reduce((n, m) => n + toNumber(m['quantity']), 0)) * 1000) / 1000;
  const outOfDate = inStock.filter((l) => l.quantity > 0 && l.expires && l.expires < (eventDate ?? today()));
  if (!items.length) return null;
  return (
    <fieldset className="space-y-3 rounded-xl border bg-card p-3">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <Field label={t('record.stockProduct')} htmlFor={`${id}-item`} help={t('record.fromStockHelp')}>
        <NativeSelect id={`${id}-item`} value={itemId} onChange={(e) => pick(e.target.value)}>
          <option value="">{t('record.notFromStock')}</option>
          {items.map((it) => (
            <option key={it.id} value={it.id}>
              {it.label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {item && name && name.toLowerCase() !== item.label.toLowerCase() ? <Notice tone="warning">{t('record.nameDiffers', { name, product: item.label })}</Notice> : null}
      {item && !lots.length ? <Notice tone="warning">{outOfDate.length ? t('record.lotsOutOfDate', { lots: outOfDate.map((l) => l.number ?? t('record.noLot')).join(', ') }) : t('record.noneInStock')}</Notice> : null}
      {item ? (
        <>
          <Field label={t('record.lot')} htmlFor={`${id}-lot`}>
            <NativeSelect id={`${id}-lot`} value={lot} onChange={(e) => onChange({ ...v, lot_number: e.target.value })}>
              <option value="">{t('record.noLot')}</option>
              {lot && !lots.some((l) => l.number === lot) ? <option value={lot}>{lot}</option> : null}
              {lots
                .filter((l) => l.number)
                .map((l) => (
                  <option key={l.number} value={l.number}>
                    {[l.number, `${labels.number(l.quantity)} ${unitLabel(item.unit)}`, l.expires ? t('record.useBy', { date: labels.date(l.expires) }) : ''].filter(Boolean).join(' · ')}
                  </option>
                ))}
            </NativeSelect>
          </Field>
          <Field
            label={more.length ? t('record.quantityFromLot', { unit: unitLabel(item.unit) }) : animalCount > 1 ? t('record.quantityUsedTotal', { count: animalCount, unit: unitLabel(item.unit) }) : t('record.quantityUsedIn', { unit: unitLabel(item.unit) })}
            htmlFor={`${id}-qty`}
            required
            error={error}
          >
            <Input id={`${id}-qty`} type="text" inputMode="decimal" value={typeof v['quantity'] === 'string' ? v['quantity'] : ''} onChange={(e) => onChange({ ...v, quantity: e.target.value })} />
          </Field>
          {short ? (
            <Notice tone="warning">
              <span className="block">{t('record.lotShort', { left: labels.number(left ?? 0), unit: unitLabel(item.unit), lot, rest: labels.number(Math.round((asked - (left ?? 0)) * 1000) / 1000) })}</span>
              <Button type="button" variant="outline" className="mt-2" onClick={() => onChange({ ...v, quantity: round(left ?? 0), more: [{ ...(otherLots[0]?.number ? { lot_number: otherLots[0].number } : {}), quantity: round(asked - (left ?? 0)) }] })}>
                {t('record.takeRest')}
              </Button>
            </Notice>
          ) : null}
          {more.map((row, i) => {
            const rowLot = String(row['lot_number'] ?? '');
            return (
              <div key={i} className="space-y-3 rounded-xl border p-3">
                <Field label={t('record.anotherLot')} htmlFor={`${id}-more-${i}-lot`}>
                  <NativeSelect id={`${id}-more-${i}-lot`} value={rowLot} onChange={(e) => setMore(more.map((r, j) => (j === i ? { ...r, lot_number: e.target.value } : r)))}>
                    <option value="">{t('record.noLot')}</option>
                    {rowLot && !lots.some((l) => l.number === rowLot) ? <option value={rowLot}>{rowLot}</option> : null}
                    {lots
                      .filter((l) => l.number && (l.number === rowLot || !chosen.has(l.number)))
                      .map((l) => (
                        <option key={l.number} value={l.number}>
                          {lotLabel(l)}
                        </option>
                      ))}
                  </NativeSelect>
                </Field>
                <Field label={t('record.quantityFromLot', { unit: unitLabel(item.unit) })} htmlFor={`${id}-more-${i}-qty`} required>
                  <Input id={`${id}-more-${i}-qty`} type="text" inputMode="decimal" value={typeof row['quantity'] === 'string' ? row['quantity'] : ''} onChange={(e) => setMore(more.map((r, j) => (j === i ? { ...r, quantity: e.target.value } : r)))} />
                </Field>
                <Button type="button" variant="ghost" onClick={() => setMore(more.filter((_, j) => j !== i))}>
                  {t('record.removeLot')}
                </Button>
              </div>
            );
          })}
          {more.length ? <p className="text-sm font-medium">{t('record.totalUsed', { quantity: labels.number(total), unit: unitLabel(item.unit) })}</p> : null}
          {animalCount > 1 && total > 0 ? <p className="text-sm text-muted-foreground">{t('record.dosePerAnimal', { dose: labels.number(Math.round((total / animalCount) * 1000) / 1000), unit: unitLabel(item.unit), count: animalCount })}</p> : null}
          {!short && otherLots.length ? (
            <Button type="button" variant="outline" onClick={() => setMore([...more, { ...(otherLots[0]?.number ? { lot_number: otherLots[0].number } : {}), quantity: '' }])}>
              {t('record.addLot')}
            </Button>
          ) : null}
        </>
      ) : null}
    </fieldset>
  );
}

/** Whether a use-by date (YYYY-MM-DD) has passed. */
const isPast = (d?: string): boolean => !!d && d < today();

/**
 * A lot of the entry's product: those with something left (or less than nothing, to set right),
 * soonest use-by first, with what is left and its date; stock without a lot number; or another
 * lot number typed in.
 */
function LotInput({ id, moduleId, subjectId, value, onChange, unit }: { id: string; moduleId: string; subjectId?: string; value: string; onChange: (v: string) => void; unit?: string }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const { modules, projection } = useFarm();
  const def = modules.find((m) => m.id === moduleId)?.subjectKinds?.find((k) => k.lots);
  const lots = def && subjectId ? allLots(projection, { moduleId, def }, subjectId).filter((l) => l.number && l.quantity !== 0) : [];
  const [other, setOther] = useState(false);
  const typed = other || (!!value && !lots.some((l) => l.number === value));
  if (typed)
    return (
      <div className="flex gap-2">
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
        <Button type="button" variant="outline" onClick={() => (setOther(false), onChange(''))}>
          {t('common.cancel')}
        </Button>
      </div>
    );
  return (
    <NativeSelect id={id} value={value} onChange={(e) => (e.target.value === '__other' ? setOther(true) : onChange(e.target.value))} disabled={!subjectId}>
      <option value="">{t('record.noLot')}</option>
      {lots.map((l) => (
        <option key={l.number} value={l.number}>
          {t(isPast(l.expires) ? 'record.lotOptionPast' : l.expires ? 'record.lotOption' : 'record.lotOptionNoDate', { lot: l.number, quantity: labels.number(l.quantity), unit: unit ?? '', date: labels.date(l.expires) })}
        </option>
      ))}
      <option value="__other">{t('record.otherLot')}</option>
    </NativeSelect>
  );
}
