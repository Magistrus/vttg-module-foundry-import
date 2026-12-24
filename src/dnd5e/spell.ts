/**
 * Заклинание Foundry (dnd5e) → запись VTTG.
 *
 * @module dnd5e/spell
 */

import type { JsonRecord } from '@/util/json';
import type { FormulaOwner } from './formula';
import type { DamagePart, EntryContext, SpellEntry } from './types';

import { htmlToMarkdown } from '@/foundry/text';
import { pick, pickNumber, pickString } from '@/util/json';
import { multiplyDice } from './formula';
import { buildEntryBase, readProperties, readSystem } from './item';
import { SCHOOLS } from './keys';
import { readActivation, readMechanics } from './mechanics';

/** Время сотворения */
const CASTING_UNITS: Readonly<Record<string, string>> = {
  action: 'action',
  bonus: 'bonus-action',
  reaction: 'reaction',
  minute: 'minute',
  hour: 'hour',
};

/** Длительность */
const DURATION_UNITS: Readonly<Record<string, string>> = {
  inst: 'instantaneous',
  turn: 'round',
  round: 'round',
  minute: 'minute',
  hour: 'hour',
  day: 'day',
  perm: 'until-dispelled',
  disp: 'until-dispelled',
  dstr: 'until-dispelled',
};

/** Дней в неделе, месяце и годе: в VTTG самая крупная единица — день */
const DAYS_PER_UNIT: Readonly<Record<string, number>> = {
  week: 7,
  month: 30,
  year: 365,
};

/** Уровни, на которых растут заговоры, и множитель кубиков */
const CANTRIP_TIERS: ReadonlyArray<readonly [level: number, factor: number]> = [
  [5, 2],
  [11, 3],
  [17, 4],
];

/** Итог перевода заклинания */
export interface ConvertedSpell {
  /** Запись */
  entry: SpellEntry;
  /** Урон, оставшийся только в описании */
  skippedDamage: number;
}

/**
 * Собирает дистанцию.
 *
 * @param system - данные заклинания
 * @returns поля дистанции
 */
function buildRange(system: JsonRecord): JsonRecord {
  const units = pickString(system, 'range.units');
  const value = pickNumber(system, 'range.value') ?? 0;

  if (units === 'self') {
    return { range: 0, rangeUnit: 'self', rangeSpecial: 'на себя' };
  }

  if (units === 'touch') {
    return { range: 0, rangeUnit: 'ft', rangeSpecial: 'касание' };
  }

  if (units === 'any') {
    return { range: 0, rangeUnit: 'ft', rangeSpecial: 'неограниченная' };
  }

  if (['ft', 'mi', 'm', 'km'].includes(units) && value > 0) {
    return { range: value, rangeUnit: units };
  }

  return {
    range: 0,
    rangeUnit: 'ft',
    rangeSpecial: pickString(system, 'range.special') || 'особая',
  };
}

/**
 * Собирает длительность.
 *
 * @param system - данные заклинания
 * @returns поля длительности
 */
function buildDuration(system: JsonRecord): JsonRecord {
  const units = pickString(system, 'duration.units');
  const value = pickNumber(system, 'duration.value') ?? 0;
  const days = DAYS_PER_UNIT[units];

  if (days) {
    return { durationValue: (value || 1) * days, durationUnit: 'day' };
  }

  const durationUnit = DURATION_UNITS[units] ?? (units ? 'special' : 'instantaneous');

  const isTimed = ['round', 'minute', 'hour', 'day'].includes(durationUnit);

  return { durationValue: isTimed ? value || 1 : 0, durationUnit };
}

/**
 * Собирает рост заговора по уровням.
 *
 * @param parts - урон на первом уровне
 * @returns ступени или undefined, если кубики не умножить
 */
function buildCantripTiers(
  parts: readonly DamagePart[],
): Array<{ level: number; parts: DamagePart[] }> | undefined {
  if (parts.length === 0) {
    return undefined;
  }

  const tiers = CANTRIP_TIERS.map(([level, factor]) => ({
    level,
    parts: parts.flatMap((part): DamagePart[] => {
      const formula = multiplyDice(part.formula, factor);

      return formula ? [{ ...part, formula }] : [];
    }),
  }));

  return tiers.every((tier) => tier.parts.length === parts.length)
    ? tiers
    : undefined;
}

/**
 * Превращает заклинание.
 *
 * @param document - документ Item вида `spell`
 * @param context - окружение
 * @param owner - кто бросает: у существа модификатор уже известен
 * @returns запись
 */
export function convertSpell(
  document: JsonRecord,
  context: EntryContext,
  owner: FormulaOwner = { kind: 'spell' },
): ConvertedSpell {
  const system = readSystem(document);

  const description = htmlToMarkdown(
    pickString(system, 'description.value'),
    context.resolveImage,
  );

  const level = Math.min(9, Math.max(0, pickNumber(system, 'level') ?? 0));
  const properties = readProperties(system);
  const mechanics = readMechanics(system, description, owner);
  const activation = readActivation(system);
  const castingTimeUnit = CASTING_UNITS[activation.type] ?? 'action';
  const range = buildRange(system);
  const isSelf = range.rangeUnit === 'self';
  const isTouch = range.rangeSpecial === 'касание';
  const image = context.resolveImage(pickString(document, 'img'));

  /**
   * Проверяет компонент в обеих формах записи.
   *
   * @param key - ключ (`vocal`, `concentration`)
   * @returns true, если он отмечен
   */
  const hasComponent = (key: string): boolean =>
    properties.includes(key) || pick(system, `components.${key}`) === true;

  const materialDescription = pickString(system, 'materials.value');
  const materialCost = pickNumber(system, 'materials.cost');

  const tiers =
    level === 0
    && (pickString(system, 'scaling.mode') === 'cantrip'
      || mechanics.scalingFormula !== undefined)
      ? buildCantripTiers(mechanics.damageParts)
      : undefined;

  return {
    skippedDamage: mechanics.skippedDamage,
    entry: {
      ...buildEntryBase(document, description, context),
      type: 'spell',
      level,
      school: SCHOOLS[pickString(system, 'school')] ?? 'evocation',
      castingTimeValue: activation.value,
      castingTimeUnit,
      ...(castingTimeUnit === 'reaction' && activation.condition
        ? { reactionTrigger: activation.condition }
        : {}),
      components: {
        verbal: hasComponent('vocal'),
        somatic: hasComponent('somatic'),
        material: hasComponent('material'),
        ...(materialDescription ? { materialDescription } : {}),
        ...(materialCost ? { materialCost } : {}),
        ...(pick(system, 'materials.consumed') === true
          ? { materialConsumed: true }
          : {}),
      },
      ...range,
      ...buildDuration(system),
      concentration: hasComponent('concentration'),
      ritual: hasComponent('ritual'),
      ...(mechanics.areaOfEffect
        ? { areaOfEffect: mechanics.areaOfEffect }
        : {}),
      targetType: mechanics.areaOfEffect
        ? 'area'
        : isSelf
          ? 'self'
          : 'creature',
      ...(mechanics.targetCount ? { targetCount: mechanics.targetCount } : {}),
      deliveryType:
        mechanics.attack ?? (isSelf ? 'self' : isTouch ? 'touch' : 'none'),
      ...(mechanics.damageParts.length > 0
        ? { damageParts: mechanics.damageParts }
        : {}),
      saveType: mechanics.saveType ?? 'none',
      ...(mechanics.saveEffect ? { saveEffect: mechanics.saveEffect } : {}),
      ...(level > 0 && mechanics.scalingFormula
        ? { scaling: { additionalDice: mechanics.scalingFormula } }
        : {}),
      ...(tiers ? { cantripScalingTiers: tiers } : {}),
      ...(image ? { image } : {}),
    },
  };
}
