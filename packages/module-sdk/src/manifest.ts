// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: MIT

/**
 * Module manifest, contract v0 (docs/adr/0002-module-architecture.md).
 *
 * Everything here is declarative data: the app, the Go server and the sync layer
 * can read it without running module code. Code entry points (sandboxed UI and
 * workers) arrive in Phase 7.
 */

/** Version of the module contract. Frozen at 1 after Phases 7/7b (see ADR 0003). */
export const MODULE_API_VERSION = 0;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

/** A JSON Schema (draft 2020-12) object. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/**
 * Icons a module can name for its entries and tabs. The app draws them in its own style, beside
 * the label (never instead of it), so every module looks at home. Data only: no image is loaded.
 * New names may be added; a name the app doesn't know shows a generic icon.
 */
export const ICON_NAMES = [
  'baby',
  'beaker',
  'calendar',
  'chart',
  'clipboard',
  'drop',
  'egg',
  'file',
  'heart',
  'house',
  'leaf',
  'list',
  'milk',
  'milk-off',
  'pill',
  'scale',
  'scissors',
  'shield',
  'sprout',
  'stethoscope',
  'syringe',
  'tag',
  'thermometer',
  'truck',
  'wheat',
] as const;
export type IconName = (typeof ICON_NAMES)[number];

/**
 * A kind of subject a module adds (a stock product is an `item`). The core keeps no state for
 * it: the module's records do.
 */
export interface SubjectKindDefinition {
  /** `^[a-z][a-z0-9_]*$`, not a core kind (animal, group, party). */
  kind: string;
  name: I18nKey;
  /**
   * How the app names one: a field of the module's record of this kind about the subject (an
   * item's name). `archived`: a boolean field; such subjects are left out of the pickers.
   * `unit`: a field holding the unit its quantities are in.
   */
  label?: { record: string; field: string; archived?: string; unit?: string; category?: string };
  /**
   * With `label.category`: the categories offered where a core entry names a product, by event
   * type (a treatment takes medicines, a vaccination vaccines). A product already picked stays.
   * Without an entry for the type, every product is offered.
   */
  categoriesFor?: Readonly<Record<string, readonly string[]>>;
  /**
   * Lots of it, in the module's records of kind `record` about the subject (a product's lots):
   * the lot number, the quantity on hand, and the use-by date. The app offers the lots in stock and
   * not past their date, soonest first, where a core entry names a product (`product_ref`).
   */
  lots?: { record: string; number: string; quantity: string; expires?: string };
}

/** A key into the module's own `i18n` strings, e.g. `species.goat`. */
export type I18nKey = string;

/** A user permission scope: core ones such as `register.write`, or `<module>.<name>` declared by a module. */
export type Scope = string;

/** Scope of an event type, optionally depending on a payload field (e.g. core.exit with cause "sale"). */
export interface ScopeRule {
  scope: Scope;
  when?: readonly { field: string; in: readonly JsonPrimitive[]; scope: Scope }[];
}

/** Which subjects an event accepts. Kinds not listed are rejected. */
export interface SubjectRules {
  kinds: Readonly<Record<string, { min?: number; max?: number }>>;
  /** Total number of subjects across kinds. */
  min?: number;
  max?: number;
}

export interface EventTypeDefinition {
  /** JSON Schema of the payload (the envelope is the same for every event). */
  schema: JsonSchema;
  schemaVersion: number;
  scope: Scope | ScopeRule;
  subjects: SubjectRules;
}

/** Plugin capabilities, each unlocking one family of RPC methods (see rpc.ts). */
export type Capability =
  | 'subjects.read'
  | 'events.read'
  | 'events.append'
  | 'records.query'
  | 'ui.navigate'
  | 'ui.toast'
  | 'scan.request'
  | 'files.export'
  | 'net.fetch'
  | 'jobs.schedule';

export interface SpeciesDefinition {
  /** Species id stored on animals, e.g. `goat`. */
  id: string;
  name: I18nKey;
  /** Typical gestation length, used for expected due dates. */
  gestationDays: number;
  /** One newborn in a birth form, with `{{n}}`: "Kid {{n}}", "Calf {{n}}". */
  newborn?: I18nKey;
  /** `crossbred` marks the breed to suggest for a young whose parents are of different breeds. */
  breeds: readonly { id: string; name: I18nKey; crossbred?: boolean }[];
}

/** An official identifier format, declared by a country module. */
export interface IdentifierFormat {
  /** ISO 3166-1 alpha-2 country code. */
  country: string;
  species: readonly string[];
  scheme: 'national_id';
  /** Values starting with this prefix must match `pattern`; others (foreign animals) are not checked. */
  prefix: string;
  /** Regular expression for the whole value, without spaces. */
  pattern: string;
  description: I18nKey;
  /** The number farmers use day to day: the last N digits. */
  workNumberDigits?: number;
  /** Electronic ID: `countryNumeric` + the national digits left-padded with zeros to `digits`. */
  eid?: { countryNumeric: string; digits: number };
  /** Older formats still found on living animals. */
  legacy?: boolean;
  /** Official source for the rule. */
  source: string;
}

/** A payload field that must or should be present, contributed by a module (usually a country). */
export interface FieldRequirement {
  eventType: string;
  /** Only when the field holds one of these values (`in`), or is filled in (`present`). */
  when?: { field: string; in?: readonly JsonPrimitive[]; present?: boolean };
  require: readonly string[];
  severity: 'error' | 'warning';
  message: I18nKey;
  source?: string;
}

/**
 * A check against the current state of the event's animals (contract addition of Phase 7,
 * ADR 0003): the entry is flagged when its date is on or before the date found at `path` in an
 * animal's state, e.g. milk recorded while `withdrawal.milk_until` hasn't passed. For an entry
 * about a group, every animal of the group present on the farm is checked.
 */
export interface StateCheck {
  eventType: string;
  /** A date (YYYY-MM-DD) in the animal's state, e.g. `withdrawal.milk_until`. */
  untilDate: string;
  severity: 'error' | 'warning';
  /** i18n key of the module, may use `{{date}}`. */
  message: I18nKey;
  /** Only when the payload field holds one of these values (e.g. milk that goes to the tank). */
  when?: { field: string; in: readonly JsonPrimitive[] };
}

/**
 * Where a projection reads a value: a dot path into the event (`payload.volume_l`, `occurred_at`),
 * or a literal. `subjects.@group.id` is the id of the entry's first subject of kind `group`.
 */
export type ValueRef = { path: string } | { literal: JsonValue };

export type ProjectionOp =
  | { op: 'set'; field: string; value: ValueRef }
  | { op: 'append'; field: string; value: ValueRef }
  | { op: 'count'; field: string }
  /** Adds the value, times `factor` (default 1): -1 subtracts (stock used from stock received). */
  | { op: 'sum'; field: string; value: ValueRef; factor?: number }
  | { op: 'min'; field: string; value: ValueRef }
  | { op: 'max'; field: string; value: ValueRef };

/**
 * A declarative reducer writing to `module_records`. Events arrive in (occurred_at, id)
 * order, so `set` keeps the latest value.
 */
export interface DeclarativeProjection {
  id: string;
  /** Event types it reacts to: the module's own, or ones listed in `reads`. */
  on: readonly string[];
  record: {
    kind: string;
    /**
     * One record per subject of the event, per event, per value of a path (e.g. `payload.dam_id`),
     * or per combination of several paths (a lot of an item: `['subjects.0.id', 'payload.lot_number']`;
     * the record's subject is the first value). The first value must be there, else no record; a
     * later one missing counts as null (the stock of an item without a lot number).
     */
    key: 'subject' | 'event' | { path: string } | { paths: readonly string[] };
    /**
     * With key `subject`: only subjects of this kind. With key `paths`: the entry's subject of this
     * kind comes first in the key, wherever it is among the subjects (a product, then its lot).
     */
    subjectKind?: string;
  };
  /** Only when the record's subject is an animal of one of these species. */
  species?: readonly string[];
  /**
   * A dot path to a list in the event (`payload.product_ref.more`): the projection runs once per
   * element, and `element.<field>` (in the key and the ops) reads that element. An event without the
   * list does nothing. (An entry that takes a product from several lots.)
   */
  each?: string;
  ops: readonly ProjectionOp[];
}

/** How the app renders one payload field in an event form. */
export interface FieldUi {
  /**
   * `toggle`: a short choice as big buttons (easier with gloves than a list). `lot`: a lot of the
   * entry's subject of a module kind (one with `lots`), with what is left and its use-by date, or
   * another lot number typed in.
   */
  widget?: 'text' | 'textarea' | 'number' | 'date' | 'select' | 'toggle' | 'checkbox' | 'animal' | 'party' | 'group' | 'hidden' | 'lot';
  /** Only shown when the entry is about this kind of subject (e.g. a head count for a group). */
  subjectKind?: string;
  /** i18n key; defaults to `field.<name>` in the module's strings. */
  label?: I18nKey;
  help?: I18nKey;
  /**
   * For `party`: only contacts with one of these roles are offered (a contact already picked
   * stays). List every role that could fit; without it, all contacts are offered.
   */
  partyRoles?: readonly string[];
  /**
   * Values offered as the person types, from the module's records of kind `record` about the
   * entry's subject of a module kind (the lot numbers of the product picked).
   */
  suggestFrom?: { record: string; field: string };
}

/** Form hints for an event type. The JSON Schema stays the source of truth for validation. */
export interface EventUiSchema {
  /** Field order; fields not listed come after, in schema order. */
  order?: readonly string[];
  fields?: Readonly<Record<string, FieldUi>>;
  /** Fields emptied by "Save and next" (what changes from one animal to the next). */
  clearOnNext?: readonly string[];
  /** Fields prefilled from the last entry of this type, whatever its subjects (the usual supplier). */
  rememberLast?: readonly string[];
  /** Fields prefilled from the last entry of this type for the same species. */
  prefillFromLast?: readonly string[];
  /** Offered on the page of animals of this sex only (milk on females). */
  forSex?: 'female' | 'male';
  /** Done often enough to be a large button on an animal's page (milk), not one of the smaller ones. */
  frequent?: boolean;
  /** Shown beside the entry's name, e.g. in the "What happened?" list. */
  icon?: IconName;
  /** The entry creates its subject of this module kind (a new product): no picker, a new id. */
  newSubject?: string;
  /**
   * Offer "Save and next" for an entry about a module subject (a delivery of several products): it
   * keeps the date and the remembered fields, and empties the product and `clearOnNext`.
   */
  nextSubject?: boolean;
  /**
   * Fields prefilled from the module's record of this kind about the subject (a product's details,
   * for an entry that gives them all again).
   */
  prefillFromRecord?: string;
}

/** A value shown from a module record. */
export interface RecordField {
  field: string;
  label: I18nKey;
  /**
   * `enum`: the value's label from the module's strings (`enum.<field>.<value>`). `subject`: the
   * field holds the id of an animal, group or contact, and its name is shown.
   */
  format?: 'text' | 'number' | 'date' | 'datetime' | 'enum' | 'subject';
  /**
   * The value from the module's records of another kind about the same subject: an item's name on
   * a row of its lots. With `sum`, added up over every such record (an item's stock over its lots).
   */
  from?: { record: string; sum?: boolean };
  /** A field of the same record that holds a unit; its label (`enum.<field>.<value>`) follows the number. */
  unitField?: string;
}

/** A panel on the animal detail page, showing one of the module's records for that animal. */
export interface AnimalPanel {
  id: string;
  title: I18nKey;
  record: { kind: string };
  fields: readonly RecordField[];
  /** Only for animals of these species. */
  species?: readonly string[];
}

/** A navigation tab listing the module's records of one kind. Pages with code arrive in Phase 7. */
export interface RecordTableTab {
  id: string;
  title: I18nKey;
  record: { kind: string };
  columns: readonly RecordField[];
  /** Row order (default: newest first by the first date column). */
  sort?: { field: string; dir: 'asc' | 'desc' };
  /** Rows whose number in this field is 0 are left out (lots used up). */
  hideWhenZero?: string;
  /**
   * Marks a row with `label` when its number in column `field` is at or below the record's own
   * `atMost` field, if that is set (a product running low).
   */
  flag?: { label: I18nKey; field: string; atMost: string };
  /** Event types offered as buttons above the table ("Set a ration"), to people who may record them. */
  actions?: readonly string[];
  /** Shown beside the tab's name in the navigation. */
  icon?: IconName;
}

/**
 * A navigation tab whose page is the module's own code, run sandboxed in an iframe and talking
 * to the app only through the RPC API (rpc.ts) with the manifest's `permissions` (Phase 7).
 */
export interface CodeTab {
  id: string;
  title: I18nKey;
  /** The code entry of the plugin package that draws the page. */
  entry: string;
  /** Shown beside the tab's name in the navigation. */
  icon?: IconName;
}

export interface Contributions {
  animalPanels?: readonly AnimalPanel[];
  navTabs?: readonly RecordTableTab[];
  codeTabs?: readonly CodeTab[];
}

/**
 * A reminder evaluated by the core from the current state (Phase 3). The due date is read
 * from each animal in the herd, from each event of a type, or from a module record, plus
 * `offsetDays`. It shows from `window.before` days before the due date until
 * `window.after` days after it (overdue), to people who have `scope`.
 */
export interface ReminderRule {
  id: string;
  /** i18n key; may use `{{animal}}` and `{{date}}` (the due date). */
  title: I18nKey;
  from:
    | { animal: string }
    | { event: string; date?: string; when?: { field: string; in: readonly JsonPrimitive[] } }
    /**
     * A date in the module's records of a kind. About the record's animal; or, with `label`, about
     * records of any subject (a lot of a stock item), named `{{what}}` from another record of the
     * same subject (the item's name). `where` then tests the record's data.
     */
    | { record: string; field: string; label?: { record: string; field: string } }
    /**
     * A total that ran low: per subject, the sum of `field` over the module's records of kind
     * `record` (every lot of an item) at or below the number in `atMost` (the item's threshold).
     * Due today, named `{{what}}` from `label`; `{{total}}` is the total.
     */
    | { total: { record: string; field: string }; atMost: { record: string; field: string }; label: { record: string; field: string } };
  offsetDays?: number;
  window: { before: number; after: number };
  /** Only animals (or events about animals) of these species. */
  species?: readonly string[];
  sex?: 'female' | 'male';
  /**
   * Conditions on the animal's state (or on the record's data, for a record reminder with
   * `label`): a path is (not) set, holds one of the values, or is a number above one.
   */
  where?: readonly ({ path: string; exists: boolean } | { path: string; in: readonly JsonPrimitive[] } | { path: string; above: number })[];
  /** Who sees it, e.g. `register.write` for something to record or notify. */
  scope: Scope;
  /** Official source, for regulatory deadlines. */
  source?: string;
  /** Show the same reminder for several animals as one row (see `ReminderGrouping`). */
  group?: ReminderGrouping;
}

/**
 * How the same reminder for several animals shows as one row in the app: the weanings of a
 * kidding season, the births of a calving to notify. Reminders group within 7 days of the
 * earliest one, or only on the same day with `sameDay`.
 */
export interface ReminderGrouping {
  /**
   * i18n key with `{{count}}` (plural forms `<key>_one`, `<key>_other`) and `{{what}}`. No date,
   * unless `sameDay` (then `{{date}}` is the day): the row shows the dates.
   */
  title: I18nKey;
  /** An event type that "Record for all" opens for those animals (e.g. `core.weaning`). */
  record?: string;
  /** A legal deadline: the row leads with the earliest one. */
  deadline?: boolean;
  /** Group only reminders due the same day (the end of one batch's withdrawal). */
  sameDay?: boolean;
}

/**
 * Rows the core computes for exports. Each has documented fields (see packages/core
 * `register.ts`): `inventory` (animals present on the end date), `movements` (one row per
 * animal per entry or exit, in date order), `treatments` (treatments and vaccinations, in
 * date order). Corrected rows carry the correction; struck-out rows stay, marked.
 */
export type ExportRowSource = 'inventory' | 'movements' | 'treatments' | 'events' | 'records';

/** How a value is shown: a date, a translated code (`enum:<field>`), species, a number, or text. */
export type ExportFormat = 'text' | 'date' | 'number' | 'species' | 'breed' | `enum:${string}`;

export interface ExportColumn {
  /** Field of the row (e.g. `national_id`, `date`, `cause`). */
  field: string;
  label: I18nKey;
  format?: ExportFormat;
  /** Relative width in the PDF (default 1). */
  width?: number;
}

/** Keep only rows whose field has one of these values (compared as text). */
export interface ExportFilter {
  field: string;
  in: readonly string[];
}

/**
 * Two sources are generic, for modules that add their own events and records:
 * - `events`: one row per effective event of the types in `events` (struck-out ones stay,
 *   marked), in date order. Fields: `date`, `type`, every payload field (the nested ones as
 *   `product_ref_quantity`), `<field>_name` for a payload `<field>_id` that is a contact or
 *   group, `<kind>_<field>` for each field of the record of an event's subject of another kind
 *   (`item_name`, `item_unit`), `reason_note` (correction or strike-out reason), `voided`.
 * - `records`: one row per module record of kind `records` (of the module's own records),
 *   with its fields, plus the record of its subject as `<kind>_<field>`.
 */
export interface ExportSection {
  id: string;
  title: I18nKey;
  rows: ExportRowSource;
  /** With `rows: 'events'`: the event types (of any module the export may read). */
  events?: readonly string[];
  /** With `rows: 'records'`: the record kind. */
  records?: string;
  where?: readonly ExportFilter[];
  columns: readonly ExportColumn[];
}

/** A printable or downloadable export (a country's register), declared as data. */
export interface ExportDefinition {
  id: string;
  title: I18nKey;
  description?: I18nKey;
  /** Who may run it (default `exports.run`). */
  scope?: Scope;
  /** Only animals of these species. */
  species?: readonly string[];
  sections: readonly ExportSection[];
  pdf?: {
    /** Lines printed on the cover page, i18n keys. */
    coverNotes?: readonly I18nKey[];
    /** Add a numbered page for visits and signatures (vets, inspectors). */
    signaturePage?: boolean;
  };
  /** Remind to print it again after this many days (a paper copy kept up to date). */
  reprintDays?: number;
  source?: string;
}

/**
 * An entry the app appends by itself every day, from a standing instruction kept in the module's
 * records (a daily feed ration for a group). Declarative: the module has no code and the server
 * never runs anything.
 *
 * The record keeps two parallel lists, written by projections from the instruction's events: the
 * dates a change took effect (`dates`, the entries' `occurred_at`) and the daily amount from then
 * on (`amounts`, 0 = stopped). For each day from the first change (at most `catchUpDays` back)
 * to today, with an amount above 0, one entry is appended. Its id is a UUIDv5 of the farm, the rule,
 * the record and the day, so two devices that generate it produce the same event and sync keeps
 * one; a day whose entry is already in the log (even struck out) is never generated again. The
 * amount of a day is the latest change on or before it. Entries are recorded by whoever has the
 * app open, and only if they may record the event type.
 */
export interface ScheduleRule {
  id: string;
  /** The module's record kind that holds the instruction. */
  record: string;
  /** Fields of the record holding the lists (see above). */
  dates: string;
  amounts: string;
  /** The event type appended (the module's own). */
  event: string;
  /** Its subjects: the record's subject (of this kind), then, if given, the one whose id is in a field of the record. */
  subjects: { kind: string; other?: { kind: string; field: string } };
  /** The payload field that receives the day's amount; `payload` adds fixed fields. */
  amountField: string;
  payload?: Readonly<Record<string, JsonValue>>;
  /** Days back to catch up after the device was closed (default 14). */
  catchUpDays?: number;
}

export interface ModuleManifest {
  /** `^[a-z][a-z0-9_]*$`, and not `core`. Also the namespace of its events. */
  id: string;
  version: string;
  apiVersion: number;
  name: I18nKey;
  dependsOn?: readonly string[];
  /** Plugin capabilities (what the module's code may do). */
  permissions?: readonly Capability[];
  /** Hosts `net.fetch` may reach. */
  network?: { hosts: readonly string[] };
  /** Event types from other namespaces the module reads (core, or its dependencies). */
  reads?: readonly string[];
  /** New user scopes, named `<id>.<name>`. */
  scopes?: Readonly<Record<Scope, I18nKey>>;
  subjectKinds?: readonly SubjectKindDefinition[];
  /** Event types, keyed `<id>.<event>`. */
  events?: Readonly<Record<string, EventTypeDefinition>>;
  species?: readonly SpeciesDefinition[];
  identifiers?: readonly IdentifierFormat[];
  requirements?: readonly FieldRequirement[];
  stateChecks?: readonly StateCheck[];
  projections?: readonly DeclarativeProjection[];
  reminders?: readonly ReminderRule[];
  exports?: readonly ExportDefinition[];
  schedules?: readonly ScheduleRule[];
  /** Form hints for the module's own event types, keyed by event type. */
  uiSchemas?: Readonly<Record<string, EventUiSchema>>;
  contributions?: Contributions;
  /** UI strings per language, e.g. `{ en: { 'species.goat': 'Goat' } }`. */
  i18n?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** Declares a module. Returns the manifest, frozen; the core registry validates it when loaded. */
export function defineModule<const M extends ModuleManifest>(manifest: M): M {
  return deepFreeze(manifest);
}
