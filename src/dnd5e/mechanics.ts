/**
 * Боевая механика предмета Foundry в одном виде.
 *
 * Система dnd5e хранила её двумя способами: до версии 4 — полями самого
 * предмета (`damage.parts`, `save`, `actionType`), с версии 4 — набором
 * «активностей». Остальной код об этой разнице не знает.
 *
 * @module dnd5e/mechanics
 */

import type { FormulaOwner } from './formula';
import type {
  Ability,
  AreaOfEffect,
  DamagePart,
  DamageType,
  SaveEffect,
} from './types';

import {
  pick,
  pickList,
  pickNumber,
  pickRecord,
  pickString,
  pickStrings,
} from '@/util/json';
import { convertFormula, markAsHealing } from './formula';
import { ABILITIES, isDamageType } from './keys';

/** Формы области */
const AREA_SHAPES: Readonly<Record<string, AreaOfEffect['shape']>> = {
  circle: 'circle',
  radius: 'circle',
  sphere: 'circle',
  cone: 'cone',
  cube: 'rect',
  square: 'rect',
  rect: 'rect',
  cylinder: 'cylinder',
  line: 'ray',
  wall: 'ray',
};

/** Ширина линии, если она не указана */
const DEFAULT_LINE_WIDTH = 5;

/** Следующая кость для хвата двумя руками */
const NEXT_DIE: Readonly<Record<number, number>> = {
  4: 6, 6: 8, 8: 10, 10: 12, 12: 12,
};

/** Урон до перевода формулы */
interface RawDamage {
  /** Формула Foundry */
  formula: string;
  /** Ключи типа урона или лечения */
  types: string[];
  /** Формула двумя руками */
  versatile?: string;
}

/** Механика предмета */
export interface Mechanics {
  /** Тип атаки; undefined — атаки нет */
  attack?: 'melee' | 'ranged';
  /** Атака заклинанием */
  isSpellAttack: boolean;
  /** Характеристика атаки, ключ Foundry; '' — по умолчанию */
  attackAbility: string;
  /** Прибавка к атаке; undefined — нет или не число */
  attackBonus?: number;
  /** Бонус атаки задан целиком, без характеристики и мастерства */
  isFlatAttack: boolean;
  /** Урон и лечение */
  damageParts: DamagePart[];
  /** Сколько частей урона перевести не удалось */
  skippedDamage: number;
  /** Спасбросок цели */
  saveType?: Ability;
  /** Сложность, если задана числом */
  saveDC?: number;
  /** От чего считается сложность, ключ Foundry; '' — от заклинаний */
  saveScaling: string;
  /** Последствие успеха */
  saveEffect?: SaveEffect;
  /** Область */
  areaOfEffect?: AreaOfEffect;
  /** Сколько целей */
  targetCount?: number;
  /** Прибавка урона за круг, формула VTTG */
  scalingFormula?: string;
}

/**
 * Собирает формулу из данных урона версии 4.
 *
 * @param damage - `{ number, denomination, bonus, custom, types }`
 * @returns урон или undefined, если он пуст
 */
function readDamageData(damage: unknown): RawDamage | undefined {
  const count = pickNumber(damage, 'number') ?? 0;
  const die = pickNumber(damage, 'denomination') ?? 0;
  const bonus = pickString(damage, 'bonus');

  const dice = count > 0 && die > 0 ? `${count}d${die}` : '';

  const formula =
    pick(damage, 'custom.enabled') === true
      ? pickString(damage, 'custom.formula')
      : [dice, bonus].filter(Boolean).join('+');

  return formula
    ? { formula, types: pickStrings(damage, 'types') }
    : undefined;
}

/**
 * Дописывает модификатор характеристики: к основному урону оружия Foundry 4
 * прибавляет его сама и в данных не хранит.
 *
 * @param damage - урон
 * @returns урон с `@mod`
 */
function withModifier(damage: RawDamage): RawDamage {
  return damage.formula.includes('@mod')
    ? damage
    : { ...damage, formula: `${damage.formula}+@mod` };
}

/**
 * Читает урон оружия версии 4 вместе с формулой двумя руками.
 *
 * @param system - данные предмета
 * @returns урон или undefined
 */
function readWeaponBaseDamage(system: unknown): RawDamage | undefined {
  const raw = readDamageData(pick(system, 'damage.base'));

  if (!raw) {
    return undefined;
  }

  const base = withModifier(raw);

  const isVersatile = pickStrings(system, 'properties').includes('ver');
  const own = readDamageData(pick(system, 'damage.versatile'));

  if (!isVersatile) {
    return base;
  }

  const die = NEXT_DIE[pickNumber(system, 'damage.base.denomination') ?? 0];

  // Пустой урон двумя руками Foundry считает следующей костью
  const versatile =
    (own && withModifier(own).formula)
    ?? (die ? base.formula.replace(/d\d+/, `d${die}`) : undefined);

  return versatile ? { ...base, versatile } : base;
}

/**
 * Читает урон в форме до версии 4.
 *
 * @param system - данные предмета
 * @returns части урона
 */
function readLegacyDamage(system: unknown): RawDamage[] {
  const versatile = pickString(system, 'damage.versatile');

  return pickList(system, 'damage.parts').flatMap((part, index) => {
    if (!Array.isArray(part)) {
      return [];
    }

    const [formula, type] = part;

    return typeof formula === 'string' && formula.trim()
      ? [
          {
            formula,
            types: typeof type === 'string' && type ? [type] : [],
            ...(index === 0 && versatile ? { versatile } : {}),
          },
        ]
      : [];
  });
}

/**
 * Переводит урон в части VTTG.
 *
 * @param damage - урон Foundry
 * @param owner - кто бросает
 * @returns часть или undefined, если формула непереводима
 */
function toDamagePart(
  damage: RawDamage,
  owner: FormulaOwner,
): DamagePart | undefined {
  const formula = convertFormula(damage.formula, owner);

  if (!formula) {
    return undefined;
  }

  const isTemporary = damage.types.includes('temphp');

  if (isTemporary || damage.types.includes('healing')) {
    return { formula: markAsHealing(formula, isTemporary) };
  }

  const types = damage.types.filter(isDamageType);
  const type: DamageType | undefined = types.length > 1 ? 'choice' : types[0];

  const versatileFormula = damage.versatile
    ? convertFormula(damage.versatile, owner)
    : undefined;

  return {
    formula,
    ...(type ? { type } : {}),
    ...(versatileFormula ? { versatileFormula } : {}),
  };
}

/**
 * Читает область воздействия.
 *
 * @param source - предмет или активность
 * @returns область или undefined
 */
function readArea(source: unknown): AreaOfEffect | undefined {
  const shape =
    AREA_SHAPES[pickString(source, 'target.template.type', 'target.type')];

  const size = pickNumber(source, 'target.template.size', 'target.value');

  if (!shape || !size) {
    return undefined;
  }

  const units = pickString(source, 'target.template.units', 'target.units');
  const width = pickNumber(source, 'target.template.width', 'target.width');
  const height = pickNumber(source, 'target.template.height');

  return {
    shape,
    size,
    ...(shape === 'ray' ? { width: width || DEFAULT_LINE_WIDTH } : {}),
    ...(shape === 'cylinder' && height ? { height } : {}),
    unit: units === 'm' ? 'm' : 'ft',
  };
}

/**
 * Читает механику предмета.
 *
 * @param system - данные предмета (`system`, раньше `data`)
 * @param description - описание: старые заклинания только в нём говорят, что
 *   успешный спасбросок снижает урон вдвое
 * @param owner - кто бросает
 * @returns механика
 */
export function readMechanics(
  system: unknown,
  description: string,
  owner: FormulaOwner,
): Mechanics {
  const activities = pickList(system, 'activities');

  /**
   * Находит первую активность одного из видов.
   *
   * @param kinds - виды
   * @returns активность или undefined
   */
  const findActivity = (...kinds: string[]): unknown =>
    activities.find((activity) => kinds.includes(pickString(activity, 'type')));

  const attackActivity = findActivity('attack');
  const saveActivity = findActivity('save');
  const actionType = pickString(system, 'actionType');

  // Главная активность: предмет VTTG несёт один бросок, а не набор
  const mainActivity =
    attackActivity ?? saveActivity ?? findActivity('damage', 'heal');

  const baseDamage =
    pick(mainActivity, 'damage.includeBase') === false
      ? undefined
      : readWeaponBaseDamage(system);

  const extraDamage =
    activities.length > 0
      ? [
          ...pickList(mainActivity, 'damage.parts').map(readDamageData),
          readDamageData(pick(mainActivity, 'healing')),
        ]
      : baseDamage
        ? []
        : readLegacyDamage(system);

  const rawDamage = [baseDamage, ...extraDamage].filter(
    (entry): entry is RawDamage => entry !== undefined,
  );

  const damageParts = rawDamage.flatMap(
    (entry) => toDamagePart(entry, owner) ?? [],
  );

  const attackKind =
    pickString(attackActivity, 'attack.type.value')
    || (/^m[ws]ak$/.test(actionType)
      ? 'melee'
      : /^r[ws]ak$/.test(actionType)
        ? 'ranged'
        : '');

  // У оружия версии 4 вид атаки пустой: он следует из самого оружия
  const weaponKind = pickString(system, 'type.value', 'weaponType');

  const attack =
    attackKind === 'melee' || attackKind === 'ranged'
      ? attackKind
      : attackActivity
        ? weaponKind.endsWith('R')
          ? 'ranged'
          : 'melee'
        : undefined;

  const saveAbility =
    pickStrings(saveActivity, 'save.ability')[0]
    ?? (pickString(saveActivity, 'save.ability')
      || pickString(system, 'save.ability'));

  const saveType = ABILITIES[saveAbility];

  const onSave = pickString(saveActivity, 'damage.onSave');

  const isHalf =
    onSave === 'half'
    || (!onSave
      && /half as much|half (?:the )?damage|половин/i.test(description));

  const saveDC =
    pickNumber(saveActivity, 'save.dc.formula')
    ?? pickNumber(system, 'save.dc');

  const area = readArea(mainActivity) ?? readArea(system);

  const scalingPart = pickList(mainActivity, 'damage.parts')[0];

  const scalingSource =
    pickString(scalingPart, 'scaling.formula')
    || (pickString(scalingPart, 'scaling.mode') === 'whole'
      && pickNumber(scalingPart, 'denomination')
      ? `${pickNumber(scalingPart, 'scaling.number') ?? 1}d${pickNumber(scalingPart, 'denomination')}`
      : '')
    || (pickString(system, 'scaling.mode') === 'level'
      ? pickString(system, 'scaling.formula')
      : '');

  const scalingFormula = scalingSource
    ? convertFormula(scalingSource, owner)
    : undefined;

  const targetCount =
    pickNumber(mainActivity, 'target.affects.count')
    ?? pickNumber(system, 'target.affects.count')
    ?? (area ? undefined : pickNumber(system, 'target.value'));

  const attackBonus = pickNumber(
    attackActivity ?? system,
    attackActivity ? 'attack.bonus' : 'attackBonus',
    'attack.bonus',
  );

  return {
    ...(attack ? { attack } : {}),
    isSpellAttack:
      actionType === 'msak'
      || actionType === 'rsak'
      || pickString(attackActivity, 'attack.type.classification') === 'spell',
    attackAbility:
      pickString(attackActivity, 'attack.ability')
      || pickString(system, 'ability'),
    ...(attackBonus ? { attackBonus } : {}),
    isFlatAttack:
      pick(attackActivity, 'attack.flat') === true
      || pick(system, 'attack.flat') === true,
    damageParts,
    skippedDamage: rawDamage.length - damageParts.length,
    ...(saveType ? { saveType } : {}),
    ...(saveType && saveDC ? { saveDC } : {}),
    saveScaling:
      pickString(saveActivity, 'save.dc.calculation')
      || pickString(system, 'save.scaling'),
    ...(saveType && damageParts.length > 0
      ? { saveEffect: isHalf ? ('half' as const) : ('none' as const) }
      : {}),
    ...(area ? { areaOfEffect: area } : {}),
    ...(targetCount && targetCount > 1 ? { targetCount } : {}),
    ...(scalingFormula ? { scalingFormula } : {}),
  };
}

/** Чем и за сколько активируется предмет */
export interface Activation {
  /** Ключ Foundry: `action`, `bonus`, `reaction`, `legendary`… */
  type: string;
  /** Количество единиц */
  value: number;
  /** Условие */
  condition: string;
}

/**
 * Читает активацию; у версии 4 без своей — берёт из первой активности.
 *
 * @param system - данные предмета
 * @returns активация
 */
export function readActivation(system: unknown): Activation {
  const own = pickRecord(system, 'activation');
  const first = pickRecord(pickList(system, 'activities')[0], 'activation');
  const source = pickString(own, 'type') ? own : first;

  return {
    type: pickString(source, 'type'),
    value: pickNumber(source, 'value', 'cost') || 1,
    condition: pickString(source, 'condition'),
  };
}
