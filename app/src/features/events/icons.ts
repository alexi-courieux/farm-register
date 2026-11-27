// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A picture for each kind of entry, beside its name: quicker to spot in a list than words alone.
 * Core entries are drawn here; a module names the icon of its own entries in its manifest
 * (`uiSchemas[type].icon`).
 */
import type { ModuleManifest } from '@farm-register/module-sdk';
import {
  ArrowRightFromLine,
  Baby,
  ClipboardList,
  FileText,
  FolderInput,
  FolderOutput,
  Heart,
  MilkOff,
  NotebookPen,
  Scale,
  ShieldPlus,
  Sprout,
  Stethoscope,
  Syringe,
  Tag,
  Truck,
  type LucideIcon,
} from 'lucide-react';
import { moduleIcon } from '@/lib/icons';

const CORE_ICONS: Readonly<Record<string, LucideIcon>> = {
  'core.birth': Baby,
  'core.breeding': Heart,
  'core.drying_off': MilkOff,
  'core.exit': ArrowRightFromLine,
  'core.group_assigned': FolderInput,
  'core.group_left': FolderOutput,
  'core.identification': Tag,
  'core.movement': Truck,
  'core.note': NotebookPen,
  'core.pregnancy_check': Stethoscope,
  'core.prescription': FileText,
  'core.treatment': Syringe,
  'core.vaccination': ShieldPlus,
  'core.weaning': Sprout,
  'core.weighing': Scale,
};

export function eventTypeIcon(type: string, modules: readonly ModuleManifest[]): LucideIcon {
  if (Object.hasOwn(CORE_ICONS, type)) return CORE_ICONS[type]!;
  const owner = modules.find((m) => m.uiSchemas && Object.hasOwn(m.uiSchemas, type));
  return moduleIcon(owner?.uiSchemas?.[type]?.icon) ?? ClipboardList;
}
