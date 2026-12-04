// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Built-in `stock` module (roadmap Phase 7b): consumables such as feed, medicines, vaccines,
 * bedding, minerals and milking supplies. Products are subjects of kind `item`. What is received,
 * used, counted and discarded is recorded per item and lot. A treatment or vaccination that names
 * a product (`product_ref`, a core field) takes it out of stock with no core change. Declarative,
 * through the public module-sdk contract.
 *
 * Records:
 * - `item`, one per product: its name, category, unit and low-stock threshold;
 * - `stock`, one per product and lot (and one for stock without a lot number): what is on hand,
 *   the expiry date, when it was last received or counted. A product's stock is the sum of its
 *   `stock` records. A count sets the lot's quantity (what was counted is what there is), so
 *   entries recorded on another phone before the count still add up right after sync.
 */
import { defineModule, MODULE_API_VERSION } from '@farm-register/module-sdk';

const CATEGORIES = ['feed', 'medicine', 'vaccine', 'bedding', 'minerals', 'milking', 'other'] as const;
const UNITS = ['kg', 'g', 'l', 'ml', 'dose', 'bale', 'bag', 'unit'] as const;
const DISCARD_REASONS = ['expired', 'damaged', 'other'] as const;

const item = { kinds: { item: { min: 1, max: 1 } }, min: 1, max: 1 } as const;
const quantity = { type: 'number', exclusiveMinimum: 0, maximum: 1_000_000 } as const;
const lotNumber = { type: 'string', minLength: 1, maxLength: 100 } as const;
const note = { type: 'string', maxLength: 500 } as const;
const uuid = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' } as const;
const date = { type: 'string', format: 'date' } as const;

/** The item's details: the same fields when added and when changed (a change gives them all again). */
const itemDetails = {
  name: { type: 'string', minLength: 1, maxLength: 100 },
  category: { type: 'string', enum: CATEGORIES },
  low_stock_at: { type: 'number', minimum: 0, maximum: 1_000_000, description: 'Remind when the stock falls to this quantity or below.' },
  note,
} as const;

/** A standing daily ration: a product given to a group. One record per product and group, whatever the order of the subjects. */
const rationOf = { kind: 'ration', key: { paths: ['subjects.@group.id'] }, subjectKind: 'item' } as const;
const rationSubjects = { kinds: { item: { min: 1, max: 1 }, group: { min: 1, max: 1 } }, min: 2, max: 2 } as const;

/** One record per product and lot: the entry's product (its subject of kind `item`), then the lot number. */
const lotOfItem = { kind: 'stock', key: { paths: ['payload.lot_number'] }, subjectKind: 'item' } as const;
/** The same record, from a core entry that names the product (`product_ref`). */
const lotOfRef = { kind: 'stock', key: { paths: ['payload.product_ref.item_id', 'payload.product_ref.lot_number'] } } as const;

const PRODUCT = { field: 'item_name', label: 'col.product', width: 1.4 } as const;
const UNIT = { field: 'item_unit', label: 'col.unit', format: 'enum:unit', width: 0.6 } as const;
const REMARK = { field: 'note', label: 'col.note', width: 1.3 } as const;
const CORRECTION = { field: 'reason_note', label: 'col.correction', width: 1.3 } as const;

const LEVEL_COLUMNS = [
  PRODUCT,
  { field: 'item_category', label: 'col.category', format: 'enum:category' },
  { field: 'lot_number', label: 'col.lot' },
  { field: 'on_hand', label: 'col.on_hand', format: 'number', width: 0.8 },
  UNIT,
  { field: 'expires_on', label: 'col.expires_on', format: 'date' },
  { field: 'last_received_at', label: 'col.last_received', format: 'date' },
] as const;

const DELIVERY_COLUMNS = [
  { field: 'date', label: 'col.date', format: 'date' },
  PRODUCT,
  { field: 'quantity', label: 'col.quantity', format: 'number', width: 0.8 },
  UNIT,
  { field: 'lot_number', label: 'col.lot' },
  { field: 'expires_on', label: 'col.expires_on', format: 'date' },
  { field: 'supplier_name', label: 'col.supplier', width: 1.3 },
  { field: 'invoice_number', label: 'col.invoice' },
  { field: 'price_eur', label: 'col.price_eur', format: 'number', width: 0.8 },
  CORRECTION,
] as const;

const USED_COLUMNS = [
  { field: 'date', label: 'col.date', format: 'date' },
  PRODUCT,
  { field: 'quantity', label: 'col.quantity', format: 'number', width: 0.8 },
  UNIT,
  { field: 'lot_number', label: 'col.lot' },
  { field: 'group_name', label: 'col.group' },
  { field: 'automatic', label: 'col.automatic', width: 0.7 },
  REMARK,
  CORRECTION,
] as const;

const DISCARDED_COLUMNS = [
  { field: 'date', label: 'col.date', format: 'date' },
  PRODUCT,
  { field: 'quantity', label: 'col.quantity', format: 'number', width: 0.8 },
  UNIT,
  { field: 'lot_number', label: 'col.lot' },
  { field: 'reason', label: 'col.reason', format: 'enum:reason' },
  REMARK,
  CORRECTION,
] as const;

const COUNT_COLUMNS = [
  { field: 'date', label: 'col.date', format: 'date' },
  PRODUCT,
  { field: 'counted_quantity', label: 'col.counted', format: 'number', width: 0.8 },
  UNIT,
  { field: 'lot_number', label: 'col.lot' },
  REMARK,
  CORRECTION,
] as const;

/** Treatments and vaccinations (core events), with the lot taken from stock when one was picked. */
const GIVEN_COLUMNS = [
  { field: 'date', label: 'col.date', format: 'date' },
  { field: 'animals', label: 'col.animals', width: 2 },
  { field: 'product', label: 'col.product', width: 1.4 },
  { field: 'quantity', label: 'col.quantity', width: 0.8 },
  { field: 'lot', label: 'col.lot' },
  { field: 'prescriber', label: 'col.prescriber' },
  { field: 'prescription_number', label: 'col.prescription' },
  { field: 'meat_until', label: 'col.meat_until', format: 'date' },
  { field: 'milk_until', label: 'col.milk_until', format: 'date' },
  { field: 'note', label: 'col.correction', width: 1.2 },
] as const;

export const stockModule = defineModule({
  id: 'stock',
  version: '0.1.0',
  apiVersion: MODULE_API_VERSION,
  name: 'module.name',
  // Treatments and vaccinations that name a product (product_ref) take it out of stock.
  reads: ['core.treatment', 'core.vaccination'],
  subjectKinds: [
    {
      kind: 'item',
      name: 'subject.item',
      label: { record: 'item', field: 'name', archived: 'archived', unit: 'unit', category: 'category' },
      // A treatment is given with a medicine, a vaccination with a vaccine (or a medicine): not feed or bedding.
      categoriesFor: { 'core.treatment': ['medicine', 'vaccine', 'minerals', 'other'], 'core.vaccination': ['vaccine', 'medicine', 'other'] },
      lots: { record: 'stock', number: 'lot_number', quantity: 'on_hand', expires: 'expires_on' },
    },
  ],
  events: {
    'stock.item_added': {
      schemaVersion: 1,
      scope: 'stock.write',
      subjects: item,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'category', 'unit'],
        properties: { ...itemDetails, unit: { type: 'string', enum: UNITS } },
      },
    },
    'stock.item_updated': {
      schemaVersion: 1,
      scope: 'stock.write',
      subjects: item,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'category'],
        properties: { ...itemDetails, archived: { type: 'boolean', description: 'No longer used: left out of the lists and reminders.' } },
      },
    },
    'stock.received': {
      schemaVersion: 1,
      scope: 'stock.write',
      subjects: item,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['quantity'],
        properties: {
          quantity,
          lot_number: lotNumber,
          expires_on: date,
          supplier_id: uuid,
          price_eur: { type: 'number', minimum: 0, maximum: 10_000_000, description: 'Total price paid, in euros.' },
          invoice_number: { type: 'string', minLength: 1, maxLength: 100 },
          note,
        },
      },
    },
    'stock.consumed': {
      schemaVersion: 1,
      scope: 'stock.write',
      // A product, and the group it went to (feed for a batch), if any.
      subjects: { kinds: { item: { min: 1, max: 1 }, group: { max: 1 } }, min: 1, max: 2 },
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['quantity'],
        properties: {
          quantity,
          lot_number: lotNumber,
          note,
          automatic: { type: 'boolean', description: 'Recorded by the app from a daily ration, not typed in.' },
        },
      },
    },
    'stock.ration_set': {
      schemaVersion: 1,
      scope: 'stock.write',
      subjects: rationSubjects,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['quantity'],
        properties: { quantity: { ...quantity, description: 'Per day, for the whole group.' }, note },
      },
    },
    'stock.ration_stopped': {
      schemaVersion: 1,
      scope: 'stock.write',
      subjects: rationSubjects,
      schema: { type: 'object', additionalProperties: false, properties: { note } },
    },
    'stock.adjusted': {
      schemaVersion: 1,
      scope: 'stock.write',
      subjects: item,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['counted_quantity'],
        properties: { counted_quantity: { type: 'number', minimum: 0, maximum: 1_000_000 }, lot_number: lotNumber, note },
      },
    },
    'stock.discarded': {
      schemaVersion: 1,
      scope: 'stock.write',
      subjects: item,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['quantity', 'reason'],
        properties: { quantity, lot_number: lotNumber, reason: { type: 'string', enum: DISCARD_REASONS }, note },
      },
    },
  },
  requirements: [
    {
      // Each delivery keeps its own use-by date only with its own lot number. A warning, not a
      // block: a half-used bottle with no label still has to be entered.
      eventType: 'stock.received',
      when: { field: 'expires_on', present: true },
      require: ['lot_number'],
      severity: 'warning',
      message: 'requirement.lot_for_use_by',
    },
  ],
  uiSchemas: {
    'stock.item_added': { order: ['name', 'category', 'unit', 'low_stock_at', 'note'], fields: { category: { widget: 'select' }, unit: { widget: 'toggle' }, note: { widget: 'textarea' } }, newSubject: 'item', icon: 'list' },
    'stock.item_updated': { order: ['name', 'category', 'low_stock_at', 'archived', 'note'], fields: { category: { widget: 'select' }, archived: { widget: 'checkbox' }, note: { widget: 'textarea' } }, prefillFromRecord: 'item', icon: 'list' },
    'stock.received': {
      order: ['quantity', 'lot_number', 'expires_on', 'supplier_id', 'price_eur', 'invoice_number', 'note'],
      fields: { lot_number: { suggestFrom: { record: 'stock', field: 'lot_number' }, help: 'help.received_lot' }, supplier_id: { widget: 'party', partyRoles: ['supplier', 'vet', 'other'] }, expires_on: { widget: 'date' }, note: { widget: 'textarea' } },
      rememberLast: ['supplier_id'],
      clearOnNext: ['quantity', 'lot_number', 'expires_on', 'price_eur', 'note'],
      nextSubject: true,
      icon: 'truck',
    },
    'stock.consumed': { order: ['lot_number', 'quantity', 'note'], fields: { lot_number: { widget: 'lot' }, note: { widget: 'textarea' } }, clearOnNext: ['quantity', 'note'], icon: 'wheat' },
    'stock.ration_set': { order: ['quantity', 'note'], fields: { quantity: { help: 'help.ration_quantity' }, note: { widget: 'textarea' } }, icon: 'wheat' },
    'stock.ration_stopped': { order: ['note'], fields: { note: { widget: 'textarea' } }, icon: 'wheat' },
    'stock.adjusted': { order: ['lot_number', 'counted_quantity', 'note'], fields: { lot_number: { widget: 'lot', help: 'help.count_lot' }, note: { widget: 'textarea' } }, clearOnNext: ['counted_quantity', 'lot_number', 'note'], icon: 'clipboard' },
    'stock.discarded': { order: ['lot_number', 'quantity', 'reason', 'note'], fields: { lot_number: { widget: 'lot' }, reason: { widget: 'toggle' }, note: { widget: 'textarea' } }, icon: 'file' },
  },
  projections: [
    {
      id: 'item',
      on: ['stock.item_added', 'stock.item_updated'],
      record: { kind: 'item', key: 'subject', subjectKind: 'item' },
      ops: [
        { op: 'set', field: 'name', value: { path: 'payload.name' } },
        { op: 'set', field: 'category', value: { path: 'payload.category' } },
        { op: 'set', field: 'low_stock_at', value: { path: 'payload.low_stock_at' } },
        { op: 'set', field: 'note', value: { path: 'payload.note' } },
      ],
    },
    {
      id: 'item_added',
      on: ['stock.item_added'],
      record: { kind: 'item', key: 'subject', subjectKind: 'item' },
      ops: [
        { op: 'set', field: 'unit', value: { path: 'payload.unit' } },
        { op: 'set', field: 'archived', value: { literal: false } },
      ],
    },
    {
      id: 'item_archived',
      on: ['stock.item_updated'],
      record: { kind: 'item', key: 'subject', subjectKind: 'item' },
      ops: [{ op: 'set', field: 'archived', value: { path: 'payload.archived' } }],
    },
    {
      id: 'received',
      on: ['stock.received'],
      record: lotOfItem,
      ops: [
        { op: 'set', field: 'lot_number', value: { path: 'payload.lot_number' } },
        { op: 'sum', field: 'on_hand', value: { path: 'payload.quantity' } },
        { op: 'sum', field: 'received_total', value: { path: 'payload.quantity' } },
        { op: 'set', field: 'expires_on', value: { path: 'payload.expires_on' } },
        { op: 'set', field: 'last_received_at', value: { path: 'occurred_at' } },
      ],
    },
    {
      id: 'used',
      on: ['stock.consumed', 'stock.discarded'],
      record: lotOfItem,
      ops: [
        { op: 'set', field: 'lot_number', value: { path: 'payload.lot_number' } },
        { op: 'sum', field: 'on_hand', value: { path: 'payload.quantity' }, factor: -1 },
      ],
    },
    {
      id: 'counted',
      on: ['stock.adjusted'],
      record: lotOfItem,
      ops: [
        { op: 'set', field: 'lot_number', value: { path: 'payload.lot_number' } },
        { op: 'set', field: 'on_hand', value: { path: 'payload.counted_quantity' } },
        { op: 'set', field: 'counted_at', value: { path: 'occurred_at' } },
      ],
    },
    {
      // A daily ration starts or changes: the dates and amounts are kept in order, so every day gets the amount in force that day.
      id: 'ration_set',
      on: ['stock.ration_set'],
      record: rationOf,
      ops: [
        { op: 'set', field: 'group_id', value: { path: 'subjects.@group.id' } },
        { op: 'append', field: 'change_on', value: { path: 'occurred_at' } },
        { op: 'append', field: 'change_quantity', value: { path: 'payload.quantity' } },
        { op: 'set', field: 'daily_quantity', value: { path: 'payload.quantity' } },
      ],
    },
    {
      id: 'ration_stopped',
      on: ['stock.ration_stopped'],
      record: rationOf,
      ops: [
        { op: 'set', field: 'group_id', value: { path: 'subjects.@group.id' } },
        { op: 'append', field: 'change_on', value: { path: 'occurred_at' } },
        { op: 'append', field: 'change_quantity', value: { literal: 0 } },
        { op: 'set', field: 'daily_quantity', value: { literal: 0 } },
      ],
    },
    {
      // A treatment or vaccination that names a product: the quantity it gives is taken out.
      id: 'given',
      on: ['core.treatment', 'core.vaccination'],
      record: lotOfRef,
      ops: [
        { op: 'set', field: 'lot_number', value: { path: 'payload.product_ref.lot_number' } },
        { op: 'sum', field: 'on_hand', value: { path: 'payload.product_ref.quantity' }, factor: -1 },
        { op: 'set', field: 'last_used_at', value: { path: 'occurred_at' } },
      ],
    },
    {
      // The same entry took more from other lots (a bottle ran out): each lot's share comes off that lot.
      id: 'given_more',
      on: ['core.treatment', 'core.vaccination'],
      each: 'payload.product_ref.more',
      record: { kind: 'stock', key: { paths: ['payload.product_ref.item_id', 'element.lot_number'] } },
      ops: [
        { op: 'set', field: 'lot_number', value: { path: 'element.lot_number' } },
        { op: 'sum', field: 'on_hand', value: { path: 'element.quantity' }, factor: -1 },
        { op: 'set', field: 'last_used_at', value: { path: 'occurred_at' } },
      ],
    },
  ],
  reminders: [
    {
      id: 'low_stock',
      title: 'reminder.low_stock',
      from: { total: { record: 'stock', field: 'on_hand' }, atMost: { record: 'item', field: 'low_stock_at' }, label: { record: 'item', field: 'name' } },
      where: [{ path: 'archived', in: [false] }],
      window: { before: 0, after: 0 },
      scope: 'stock.write',
    },
    {
      // A lot that is still in stock, from a month before its expiry date to three months after.
      id: 'lot_expiry',
      title: 'reminder.lot_expiry',
      from: { record: 'stock', field: 'expires_on', label: { record: 'item', field: 'name' } },
      where: [{ path: 'on_hand', above: 0 }],
      window: { before: 30, after: 90 },
      scope: 'stock.write',
    },
  ],
  schedules: [
    {
      // Every day, the app records what each ration gives the group. Same id on every device, so one entry.
      id: 'daily_ration',
      record: 'ration',
      dates: 'change_on',
      amounts: 'change_quantity',
      event: 'stock.consumed',
      subjects: { kind: 'item', other: { kind: 'group', field: 'group_id' } },
      amountField: 'quantity',
      payload: { automatic: true },
      catchUpDays: 14,
    },
  ],
  exports: [
    {
      id: 'stock',
      title: 'export.stock',
      description: 'export.stock_help',
      sections: [
        { id: 'levels', title: 'export.levels', rows: 'records', records: 'stock', columns: [...LEVEL_COLUMNS] },
        { id: 'deliveries', title: 'export.deliveries', rows: 'events', events: ['stock.received'], columns: [...DELIVERY_COLUMNS] },
        { id: 'used', title: 'export.used', rows: 'events', events: ['stock.consumed'], columns: [...USED_COLUMNS] },
        { id: 'discarded', title: 'export.discarded', rows: 'events', events: ['stock.discarded'], columns: [...DISCARDED_COLUMNS] },
        { id: 'counts', title: 'export.counts', rows: 'events', events: ['stock.adjusted'], columns: [...COUNT_COLUMNS] },
      ],
    },
    {
      // What came in and what was given, with lot numbers: for the vet's visit and inspections.
      id: 'medicines',
      title: 'export.medicines',
      description: 'export.medicines_help',
      sections: [
        { id: 'deliveries', title: 'export.med_deliveries', rows: 'events', events: ['stock.received'], where: [{ field: 'item_category', in: ['medicine', 'vaccine'] }], columns: [...DELIVERY_COLUMNS] },
        { id: 'given', title: 'export.med_given', rows: 'treatments', columns: [...GIVEN_COLUMNS] },
      ],
    },
    {
      // Purchases and use of feed, for organic certification and the accountant.
      id: 'feed',
      title: 'export.feed',
      description: 'export.feed_help',
      sections: [
        { id: 'deliveries', title: 'export.feed_deliveries', rows: 'events', events: ['stock.received'], where: [{ field: 'item_category', in: ['feed'] }], columns: [...DELIVERY_COLUMNS] },
        { id: 'used', title: 'export.feed_used', rows: 'events', events: ['stock.consumed'], where: [{ field: 'item_category', in: ['feed'] }], columns: [...USED_COLUMNS] },
      ],
    },
  ],
  contributions: {
    navTabs: [
      {
        id: 'stock',
        title: 'tab.stock',
        icon: 'list',
        record: { kind: 'item' },
        flag: { label: 'tab.low', field: 'on_hand', atMost: 'low_stock_at' },
        columns: [
          { field: 'name', label: 'field.name' },
          { field: 'on_hand', label: 'field.on_hand', format: 'number', from: { record: 'stock', sum: true }, unitField: 'unit' },
          { field: 'category', label: 'field.category', format: 'enum' },
          { field: 'low_stock_at', label: 'field.low_stock_at', format: 'number' },
        ],
      },
      {
        id: 'rations',
        title: 'tab.rations',
        icon: 'wheat',
        record: { kind: 'ration' },
        hideWhenZero: 'daily_quantity',
        actions: ['stock.ration_set', 'stock.ration_stopped'],
        columns: [
          { field: 'name', label: 'field.name', from: { record: 'item' } },
          { field: 'group_id', label: 'field.group', format: 'subject' },
          { field: 'daily_quantity', label: 'field.per_day', format: 'number' },
          { field: 'unit', label: 'field.unit', format: 'enum', from: { record: 'item' } },
        ],
      },
      {
        id: 'lots',
        title: 'tab.lots',
        icon: 'tag',
        record: { kind: 'stock' },
        sort: { field: 'expires_on', dir: 'asc' },
        hideWhenZero: 'on_hand',
        columns: [
          { field: 'name', label: 'field.name', from: { record: 'item' } },
          { field: 'lot_number', label: 'field.lot_number' },
          { field: 'on_hand', label: 'field.on_hand', format: 'number' },
          { field: 'unit', label: 'field.unit', format: 'enum', from: { record: 'item' } },
          { field: 'expires_on', label: 'field.expires_on', format: 'date' },
        ],
      },
    ],
  },
  i18n: {
    en: {
      'module.name': 'Stock',
      'subject.item': 'Product',
      'event.item_added': 'New product',
      'event.item_updated': 'Product details',
      'event.received': 'Received',
      'event.consumed': 'Used',
      'event.adjusted': 'Stock count',
      'event.discarded': 'Thrown away',
      'field.name': 'Product',
      'field.category': 'Type',
      'field.unit': 'Unit',
      'field.low_stock_at': 'Warn me when down to',
      'field.low_stock_at_unit': 'Warn me when down to ({{unit}})',
      'field.note': 'Note',
      'field.archived': 'No longer used',
      'field.quantity': 'Quantity',
      'field.quantity_unit': 'Quantity ({{unit}})',
      'field.lot_number': 'Lot / batch no.',
      'field.expires_on': 'Use by',
      'field.supplier_id': 'Supplier',
      'field.price_eur': 'Total price paid (€)',
      'field.invoice_number': 'Invoice or delivery note no.',
      'field.counted_quantity': 'Quantity counted',
      'field.counted_quantity_unit': 'Quantity counted ({{unit}})',
      'help.count_lot': 'Count one lot at a time: the others stay as they are.',
      'help.received_lot': 'As printed on the pack. Give one if there is a use-by date, so each delivery keeps its own.',
      'field.reason': 'Why',
      'field.on_hand': 'In stock',
      'enum.category.feed': 'Feed',
      'enum.category.medicine': 'Medicine',
      'enum.category.vaccine': 'Vaccine',
      'enum.category.bedding': 'Bedding',
      'enum.category.minerals': 'Minerals',
      'enum.category.milking': 'Milking supplies',
      'enum.category.other': 'Other',
      'enum.unit.kg': 'kg',
      'enum.unit.g': 'g',
      'enum.unit.l': 'L',
      'enum.unit.ml': 'mL',
      'enum.unit.dose': 'doses',
      'enum.unit.bale': 'bales',
      'enum.unit.bag': 'bags',
      'enum.unit.unit': 'units',
      'enum.reason.expired': 'Out of date',
      'enum.reason.damaged': 'Damaged',
      'enum.reason.other': 'Other',
      'reminder.low_stock': '{{what}} is running low ({{total}} left)',
      'reminder.lot_expiry': '{{what}}: use by {{date}}',
      'tab.stock': 'Stock',
      'tab.lots': 'Lots',
      'tab.low': 'Low',
      'tab.rations': 'Rations',
      'event.ration_set': 'Daily ration',
      'event.ration_stopped': 'Stop a ration',
      'field.automatic': 'Recorded automatically',
      'field.group': 'Group',
      'field.per_day': 'Per day',
      'help.ration_quantity': 'Per day, for the whole group. The app records it every day, and a stock count puts the stock right if it drifts. Setting a ration again changes it from that date.',
      'col.automatic': 'Automatic',
      'requirement.lot_for_use_by': 'No lot number: this use-by date replaces the one of any other stock of this product without a lot number.',
      'export.stock': 'Stock',
      'export.stock_help': 'What is in stock, and what was received, used, thrown away and counted.',
      'export.levels': 'Stock levels',
      'export.deliveries': 'Deliveries',
      'export.used': 'Used',
      'export.discarded': 'Thrown away',
      'export.counts': 'Stock counts',
      'export.medicines': 'Medicine log',
      'export.medicines_help': 'Medicines and vaccines received, and treatments given, with lot numbers. For the vet and for inspections.',
      'export.med_deliveries': 'Medicines and vaccines received',
      'export.med_given': 'Treatments and vaccinations given',
      'export.feed': 'Feed purchases',
      'export.feed_help': 'Feed received and used, for organic certification and the accountant.',
      'export.feed_deliveries': 'Feed received',
      'export.feed_used': 'Feed used',
      'col.product': 'Product',
      'col.category': 'Type',
      'col.lot': 'Lot no.',
      'col.on_hand': 'In stock',
      'col.unit': 'Unit',
      'col.expires_on': 'Use by',
      'col.last_received': 'Last received',
      'col.date': 'Date',
      'col.quantity': 'Quantity',
      'col.supplier': 'Supplier',
      'col.invoice': 'Invoice / delivery note',
      'col.price_eur': 'Price (€)',
      'col.group': 'Group',
      'col.note': 'Note',
      'col.correction': 'Correction',
      'col.reason': 'Why',
      'col.counted': 'Counted',
      'col.animals': 'Animals',
      'col.prescriber': 'Prescriber',
      'col.prescription': 'Prescription no.',
      'col.meat_until': 'Meat withdrawal until',
      'col.milk_until': 'Milk withdrawal until',
    },
    fr: {
      'module.name': 'Stocks',
      'subject.item': 'Produit',
      'event.item_added': 'Nouveau produit',
      'event.item_updated': 'Fiche produit',
      'event.received': 'Réception',
      'event.consumed': 'Utilisation',
      'event.adjusted': 'Inventaire',
      'event.discarded': 'Mise au rebut',
      'field.name': 'Produit',
      'field.category': 'Type',
      'field.unit': 'Unité',
      'field.low_stock_at': 'Me prévenir quand il reste',
      'field.low_stock_at_unit': 'Me prévenir quand il reste ({{unit}})',
      'field.note': 'Remarque',
      'field.archived': "N'est plus utilisé",
      'field.quantity': 'Quantité',
      'field.quantity_unit': 'Quantité ({{unit}})',
      'field.lot_number': 'N° de lot',
      'field.expires_on': 'À utiliser avant',
      'field.supplier_id': 'Fournisseur',
      'field.price_eur': 'Prix total payé (€)',
      'field.invoice_number': 'N° de facture ou de bon de livraison',
      'field.counted_quantity': 'Quantité comptée',
      'field.counted_quantity_unit': 'Quantité comptée ({{unit}})',
      'help.count_lot': 'Un lot à la fois : les autres restent comme ils sont.',
      'help.received_lot': "Tel qu'imprimé sur l'emballage. Indiquez-le s'il y a une date limite, pour que chaque livraison garde la sienne.",
      'field.reason': 'Pourquoi',
      'field.on_hand': 'En stock',
      'enum.category.feed': 'Aliment',
      'enum.category.medicine': 'Médicament',
      'enum.category.vaccine': 'Vaccin',
      'enum.category.bedding': 'Litière',
      'enum.category.minerals': 'Minéraux',
      'enum.category.milking': 'Produits de traite',
      'enum.category.other': 'Autre',
      'enum.unit.kg': 'kg',
      'enum.unit.g': 'g',
      'enum.unit.l': 'L',
      'enum.unit.ml': 'mL',
      'enum.unit.dose': 'doses',
      'enum.unit.bale': 'bottes',
      'enum.unit.bag': 'sacs',
      'enum.unit.unit': 'unités',
      'enum.reason.expired': 'Périmé',
      'enum.reason.damaged': 'Abîmé',
      'enum.reason.other': 'Autre',
      'reminder.low_stock': '{{what}} : stock bas (il reste {{total}})',
      'reminder.lot_expiry': '{{what}} : à utiliser avant le {{date}}',
      'tab.stock': 'Stocks',
      'tab.lots': 'Lots',
      'tab.low': 'Bas',
      'tab.rations': 'Rations',
      'event.ration_set': 'Ration quotidienne',
      'event.ration_stopped': 'Arrêter une ration',
      'field.automatic': 'Enregistré automatiquement',
      'field.group': 'Groupe',
      'field.per_day': 'Par jour',
      'help.ration_quantity': "Par jour, pour tout le groupe. L'application l'enregistre chaque jour, et un inventaire remet le stock juste s'il dérive. Refaire une ration la change à partir de cette date.",
      'col.automatic': 'Automatique',
      'requirement.lot_for_use_by': "Pas de n° de lot : cette date limite remplace celle du reste du stock de ce produit sans n° de lot.",
      'export.stock': 'Stocks',
      'export.stock_help': 'Ce qui est en stock, et ce qui a été reçu, utilisé, jeté et compté.',
      'export.levels': 'Niveaux de stock',
      'export.deliveries': 'Réceptions',
      'export.used': 'Utilisations',
      'export.discarded': 'Mises au rebut',
      'export.counts': 'Inventaires',
      'export.medicines': 'Registre des médicaments',
      'export.medicines_help': 'Médicaments et vaccins reçus, et traitements donnés, avec les numéros de lot. Pour le vétérinaire et les contrôles.',
      'export.med_deliveries': 'Médicaments et vaccins reçus',
      'export.med_given': 'Traitements et vaccinations réalisés',
      'export.feed': 'Achats d’aliments',
      'export.feed_help': 'Aliments reçus et utilisés, pour la certification bio et le comptable.',
      'export.feed_deliveries': 'Aliments reçus',
      'export.feed_used': 'Aliments utilisés',
      'col.product': 'Produit',
      'col.category': 'Type',
      'col.lot': 'N° de lot',
      'col.on_hand': 'En stock',
      'col.unit': 'Unité',
      'col.expires_on': 'À utiliser avant',
      'col.last_received': 'Dernière réception',
      'col.date': 'Date',
      'col.quantity': 'Quantité',
      'col.supplier': 'Fournisseur',
      'col.invoice': 'Facture / bon de livraison',
      'col.price_eur': 'Prix (€)',
      'col.group': 'Groupe',
      'col.note': 'Remarque',
      'col.correction': 'Correction',
      'col.reason': 'Pourquoi',
      'col.counted': 'Compté',
      'col.animals': 'Animaux',
      'col.prescriber': 'Prescripteur',
      'col.prescription': 'N° d’ordonnance',
      'col.meat_until': 'Fin d’attente viande',
      'col.milk_until': 'Fin d’attente lait',
    },
  },
});

export default stockModule;
