// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The icons modules can name in their manifest (`ICON_NAMES` in the module SDK), drawn in the
 * app's style. Typed as a full record: adding a name to the SDK fails the typecheck until it
 * has a picture here.
 */
import type { IconName } from '@farm-register/module-sdk';
import {
  Baby,
  Calendar,
  ChartLine,
  ClipboardList,
  Droplet,
  Egg,
  FileText,
  FlaskConical,
  Heart,
  House,
  Leaf,
  List,
  Milk,
  MilkOff,
  Pill,
  Scale,
  Scissors,
  Shield,
  Sprout,
  Stethoscope,
  Syringe,
  Tag,
  Thermometer,
  Truck,
  Wheat,
  type LucideIcon,
} from 'lucide-react';

const MODULE_ICONS: Readonly<Record<IconName, LucideIcon>> = {
  baby: Baby,
  beaker: FlaskConical,
  calendar: Calendar,
  chart: ChartLine,
  clipboard: ClipboardList,
  drop: Droplet,
  egg: Egg,
  file: FileText,
  heart: Heart,
  house: House,
  leaf: Leaf,
  list: List,
  milk: Milk,
  'milk-off': MilkOff,
  pill: Pill,
  scale: Scale,
  scissors: Scissors,
  shield: Shield,
  sprout: Sprout,
  stethoscope: Stethoscope,
  syringe: Syringe,
  tag: Tag,
  thermometer: Thermometer,
  truck: Truck,
  wheat: Wheat,
};

/** The picture for a name from a module's manifest; undefined for a name this app doesn't know. */
export function moduleIcon(name: string | undefined): LucideIcon | undefined {
  return name && Object.hasOwn(MODULE_ICONS, name) ? MODULE_ICONS[name as IconName] : undefined;
}
