// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** A picture for each kind of entry, beside its name: quicker to spot in a list than words alone. */
import { ArrowRightFromLine, Baby, ClipboardList, Droplets, FileText, FolderInput, Heart, Milk, MilkOff, Scale, ShieldPlus, Sprout, Stethoscope, Syringe, Tag, Truck, type LucideIcon } from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  'core.birth': Baby,
  'core.breeding': Heart,
  'core.drying_off': MilkOff,
  'core.exit': ArrowRightFromLine,
  'core.group_assigned': FolderInput,
  'core.identification': Tag,
  'core.movement': Truck,
  'core.pregnancy_check': Stethoscope,
  'core.prescription': FileText,
  'core.treatment': Syringe,
  'core.vaccination': ShieldPlus,
  'core.weaning': Sprout,
  'core.weighing': Scale,
  'dairy.lactation_started': Droplets,
  'dairy.milk_recorded': Milk,
};

export function eventTypeIcon(type: string): LucideIcon {
  return ICONS[type] ?? ClipboardList;
}
