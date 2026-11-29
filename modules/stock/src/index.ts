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

/** One record per product and lot: the entry's product (its subject of kind `item`), then the lot number. */
const lotOfItem = { kind: 'stock', key: { paths: ['payload.lot_number'] }, subjectKind: 'item' } as const;
/** The same record, from a core entry that names the product (`product_ref`). */
const lotOfRef = { kind: 'stock', key: { paths: ['payload.product_ref.item_id', 'payload.product_ref.lot_number'] } } as const;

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
      label: { record: 'item', field: 'name', archived: 'archived', unit: 'unit' },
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
        properties: { quantity, lot_number: lotNumber, note },
      },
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
  uiSchemas: {
    'stock.item_added': { order: ['name', 'category', 'unit', 'low_stock_at', 'note'], fields: { category: { widget: 'select' }, unit: { widget: 'toggle' }, note: { widget: 'textarea' } }, newSubject: 'item', icon: 'list' },
    'stock.item_updated': { order: ['name', 'category', 'low_stock_at', 'archived', 'note'], fields: { category: { widget: 'select' }, archived: { widget: 'checkbox' }, note: { widget: 'textarea' } }, prefillFromRecord: 'item', icon: 'list' },
    'stock.received': {
      order: ['quantity', 'lot_number', 'expires_on', 'supplier_id', 'price_eur', 'invoice_number', 'note'],
      fields: { lot_number: { suggestFrom: { record: 'stock', field: 'lot_number' }, help: 'help.received_lot' }, supplier_id: { widget: 'party', partyRoles: ['supplier', 'vet', 'other'] }, expires_on: { widget: 'date' }, note: { widget: 'textarea' } },
      rememberLast: ['supplier_id'],
      clearOnNext: ['quantity', 'lot_number', 'expires_on', 'price_eur', 'note'],
      icon: 'truck',
    },
    'stock.consumed': { order: ['lot_number', 'quantity', 'note'], fields: { lot_number: { widget: 'lot' }, note: { widget: 'textarea' } }, clearOnNext: ['quantity', 'note'], icon: 'wheat' },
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
  contributions: {
    navTabs: [
      {
        id: 'stock',
        title: 'tab.stock',
        icon: 'list',
        record: { kind: 'item' },
        columns: [
          { field: 'name', label: 'field.name' },
          { field: 'on_hand', label: 'field.on_hand', format: 'number', from: { record: 'stock', sum: true } },
          { field: 'unit', label: 'field.unit', format: 'enum' },
          { field: 'category', label: 'field.category', format: 'enum' },
          { field: 'low_stock_at', label: 'field.low_stock_at', format: 'number' },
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
    },
  },
});

export default stockModule;
