import { ADVANTAGE } from '../constants/advantage.const';
import { Advantage, SelectionOption } from '../models/advantage.model';
import { getAdvantageBaseName, getAdvantageQualifier, selectionOptionsFor } from './utils';

// Ahnenblut: a blood BENEFIT (AhnenblutArray, e.g. "Drachenblut: (Vorteil)") may be gated to certain
// ancestor types picked on the matching ancestry advantage (AhnenblutAhnArray, e.g. "Drachenblut (Ahn)").
// Both share the blood group as `selection.param` ("Drachen", "Feen", …). The allowed ancestor slugs sit
// on the benefit option as `requiresAncestor` (generated from the option's "Voraussetzungen:" line).
// Shared by the validation rule and the traits tab, so the error and the dropdown hint read the same.

const BENEFIT_SELECTION = 'AhnenblutArray';
const ANCESTRY_SELECTION = 'AhnenblutAhnArray';

/** Blood group → the ancestry advantage whose selection picks the ancestor type. */
const ANCESTRY_BY_GROUP = new Map<string, Advantage>(
  ADVANTAGE.filter((a) => a.selection?.id === ANCESTRY_SELECTION && a.selection.param).map((a) => [a.selection!.param!, a]),
);
const CATALOG_BY_NAME = new Map<string, Advantage>(ADVANTAGE.map((a) => [a.name, a]));

/** Blood group of a benefit entry ("Drachen" for drachenblutvorteil_…), or undefined for anything else. */
export function benefitGroupOf(name: string): string | undefined {
  const base = CATALOG_BY_NAME.get(getAdvantageBaseName(name));
  return base?.selection?.id === BENEFIT_SELECTION ? base.selection.param : undefined;
}

/** The chosen benefit option of a benefit pick ("drachenblutvorteil_feuerhand" → Feuerhand), if any. */
export function benefitOptionOf(name: string): SelectionOption | undefined {
  const base = CATALOG_BY_NAME.get(getAdvantageBaseName(name));
  const q = getAdvantageQualifier(name);
  return base && q ? selectionOptionsFor(base).find((o) => o.name === q) : undefined;
}

/** The ancestor-type slug the character picked for a blood group (from the "(Ahn)" pick), if any. */
export function chosenAncestorOf(group: string, picks: readonly Advantage[]): string | undefined {
  const ancestry = ANCESTRY_BY_GROUP.get(group);
  if (!ancestry) return undefined;
  for (const a of picks) if (getAdvantageBaseName(a.name) === ancestry.name) return getAdvantageQualifier(a.name);
  return undefined;
}

/** Display label of an ancestor-type slug ("kaiserdrache" → "Kaiserdrache"). */
export function ancestorLabel(group: string, ancestor: string): string {
  const ancestry = ANCESTRY_BY_GROUP.get(group);
  return (ancestry ? selectionOptionsFor(ancestry).find((o) => o.name === ancestor)?.label : undefined) ?? ancestor;
}

/** Blood name without the "(Ahn)" suffix ("Drachenblut"), for messages. */
export function bloodLabel(group: string): string {
  return (ANCESTRY_BY_GROUP.get(group)?.label ?? 'Ahnenblut').replace(/\s*\(Ahn\)\s*$/, '');
}

/** True when the option is open to that ancestor (or to every ancestor). */
export function ancestorAllows(option: SelectionOption, ancestor: string): boolean {
  return !option.requiresAncestor?.length || option.requiresAncestor.includes(ancestor);
}

/**
 * Short German description of an option's ancestor gate, or null when every ancestor may take it.
 * Phrased from whichever side is shorter: "nur Kaiserdrache" for a few allowed types, "nicht
 * Gletscherwurm" when only a few are excluded (the PDF's own "alle außer …" options).
 */
export function ancestorRestriction(group: string, option: SelectionOption): string | null {
  const allowed = option.requiresAncestor;
  if (!allowed?.length) return null;
  const ancestry = ANCESTRY_BY_GROUP.get(group);
  const all = ancestry ? selectionOptionsFor(ancestry).map((o) => o.name) : allowed;
  const excluded = all.filter((n) => !allowed.includes(n));
  const join = (names: string[]) => names.map((n) => ancestorLabel(group, n)).join(', ');
  return excluded.length && excluded.length < allowed.length ? `nicht ${join(excluded)}` : `nur ${join(allowed)}`;
}
