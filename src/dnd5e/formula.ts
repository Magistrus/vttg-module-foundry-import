/**
 * Формулы Foundry → формулы VTTG.
 *
 * Формула, которую нельзя перевести точно (бросок с перебросом, ссылка на
 * ресурс класса), не угадывается: лучше оставить урон в описании, чем бросать
 * не то.
 *
 * @module dnd5e/formula
 */

import { ABILITIES } from './keys';

/** Кто бросает: от этого зависит, что подставлять вместо модификатора */
export type FormulaOwner =
  /** Оружие: модификатор характеристики система прибавит сама */
  | { kind: 'weapon' }
  /** Заклинание: модификатор — `@mod.spell` */
  | { kind: 'spell' }
  /** Существо: всё считается числами заранее */
  | {
      kind: 'creature';
      /** Модификатор характеристики этой атаки */
      modifier: number;
      /** Модификаторы всех характеристик по ключам Foundry */
      modifiers: Readonly<Record<string, number>>;
      /** Бонус мастерства */
      proficiency: number;
    };

/** Что может стоять в готовой формуле, кроме переменных и буквы «к» */
const PLAIN_FORMULA = /^[\d+\-*/() ]+$/;

/** Переменные, которые понимает система VTTG */
const KNOWN_VARIABLES =
  /@(?:mod\.(?:str|dex|con|int|wis|cha|spell)|prof|level)(?![\w.])/g;

/**
 * Складывает плоские слагаемые: `1к8 + 3 + 2` → `1к8+5`.
 *
 * Трогает только суммы без скобок и умножения.
 *
 * @param formula - формула без пробелов
 * @returns короткая формула
 */
function collapseConstants(formula: string): string {
  if (/[*/()]/.test(formula)) {
    return formula;
  }

  const terms = formula.match(/[+-]*[^+-]+/g) ?? [];
  const kept: string[] = [];
  let constant = 0;

  for (const term of terms) {
    const signs = /^[+-]*/.exec(term)?.[0] ?? '';
    const isNegative = (signs.match(/-/g) ?? []).length % 2 === 1;
    const body = term.slice(signs.length);

    if (/^\d+$/.test(body)) {
      constant += isNegative ? -Number(body) : Number(body);
    } else {
      kept.push(`${isNegative ? '-' : kept.length > 0 ? '+' : ''}${body}`);
    }
  }

  if (constant !== 0 || kept.length === 0) {
    kept.push(constant > 0 && kept.length > 0 ? `+${constant}` : `${constant}`);
  }

  return kept.join('');
}

/**
 * Переводит формулу.
 *
 * @param raw - формула Foundry
 * @param owner - кто бросает
 * @returns формула VTTG или undefined, если точно перевести нельзя
 */
export function convertFormula(
  raw: string,
  owner: FormulaOwner,
): string | undefined {
  let formula = raw
    // Подписи частей: `1d6[огонь]`
    .replace(/\[[^\]]*\]/g, '')
    .replace(/@attributes\.prof(?:\.\w+)?(?![\w.])/g, '@prof')
    .replace(/@details\.level(?![\w.])/g, '@level')
    .replace(/@abilities\.(\w{3})\.mod(?![\w.])/g, '@mod.$1')
    .replace(/\s+/g, '');

  if (owner.kind === 'weapon') {
    // Модификатор снимаем только отдельным слагаемым: `2*@mod` — уже не он
    formula = formula
      .replace(/\+@mod(?![\w.*/])/g, '')
      .replace(/^@mod(?![\w.*/])\+?/, '');
  } else if (owner.kind === 'spell') {
    formula = formula.replace(/@mod(?![\w.])/g, '@mod.spell');
  } else {
    formula = formula
      .replace(/@mod\.(\w{3})(?![\w.])/g, (match, key: string) =>
        key in owner.modifiers ? String(owner.modifiers[key]) : match,
      )
      .replace(/@mod(?![\w.])/g, String(owner.modifier))
      .replace(/@prof(?![\w.])/g, String(owner.proficiency));
  }

  if (!formula) {
    return undefined;
  }

  // Кубик без количества (`d6`) — один кубик
  formula = formula
    .replace(/(^|[^\d)])d(?=\d)/gi, '$11к')
    .replace(/(\d)d(?=\d)/gi, '$1к');

  const rest = formula.replace(KNOWN_VARIABLES, '1').replace(/(\d)к(?=\d)/g, '$1');

  if (!PLAIN_FORMULA.test(rest)) {
    return undefined;
  }

  return collapseConstants(formula);
}

/**
 * Помечает формулу лечением: токен ставится после первого числа или кубика.
 *
 * @param formula - формула VTTG
 * @param isTemporary - временные хиты
 * @returns формула с `@heal`
 */
export function markAsHealing(formula: string, isTemporary: boolean): string {
  const token = isTemporary ? '@heal.temp' : '@heal';
  const marked = formula.replace(/^(\d+(?:к\d+)?)/, `$1${token}`);

  return marked === formula ? `0${token}+${formula}` : marked;
}

/**
 * Умножает количество кубиков: `1к10` × 3 → `3к10`.
 *
 * @param formula - формула
 * @param factor - во сколько раз
 * @returns формула или undefined, если в ней не один вид кубика
 */
export function multiplyDice(
  formula: string,
  factor: number,
): string | undefined {
  const match = /^(\d+)(к\d+)((?:@heal(?:\.temp)?)?(?:[+-](?:\d+|@mod\.spell))?)$/.exec(
    formula,
  );

  return match
    ? `${Number(match[1]) * factor}${match[2] ?? ''}${match[3] ?? ''}`
    : undefined;
}

/**
 * Считает модификатор характеристики.
 *
 * @param score - значение
 * @returns модификатор
 */
export function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

/**
 * Проверяет ключ характеристики Foundry.
 *
 * @param key - ключ
 * @returns true для `str`, `dex`…
 */
export function isAbilityKey(key: string): boolean {
  return key in ABILITIES;
}
