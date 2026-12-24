/**
 * Ключи системы dnd5e из Foundry → ключи системы VTTG.
 *
 * @module dnd5e/keys
 */

import type { Ability, DamageType } from './types';

/** Характеристики */
export const ABILITIES: Readonly<Record<string, Ability>> = {
  str: 'strength',
  dex: 'dexterity',
  con: 'constitution',
  int: 'intelligence',
  wis: 'wisdom',
  cha: 'charisma',
};

/** Навыки */
export const SKILLS: Readonly<Record<string, string>> = {
  acr: 'acrobatics',
  ani: 'animalHandling',
  arc: 'arcana',
  ath: 'athletics',
  dec: 'deception',
  his: 'history',
  ins: 'insight',
  inv: 'investigation',
  itm: 'intimidation',
  med: 'medicine',
  nat: 'nature',
  per: 'persuasion',
  prc: 'perception',
  prf: 'performance',
  rel: 'religion',
  slt: 'sleightOfHand',
  ste: 'stealth',
  sur: 'survival',
};

/** Размеры */
export const SIZES: Readonly<Record<string, string>> = {
  tiny: 'tiny',
  sm: 'small',
  med: 'medium',
  lg: 'large',
  huge: 'huge',
  grg: 'gargantuan',
};

/** Школы магии */
export const SCHOOLS: Readonly<Record<string, string>> = {
  abj: 'abjuration',
  con: 'conjuration',
  div: 'divination',
  enc: 'enchantment',
  evo: 'evocation',
  ill: 'illusion',
  nec: 'necromancy',
  trs: 'transmutation',
};

/** Типы урона */
const DAMAGE_TYPES: ReadonlySet<string> = new Set<DamageType>([
  'slashing', 'piercing', 'bludgeoning', 'fire', 'cold', 'lightning', 'thunder',
  'poison', 'acid', 'necrotic', 'radiant', 'force', 'psychic',
]);

/** Состояния, иммунитет к которым понимает VTTG */
const CONDITIONS: ReadonlySet<string> = new Set([
  'blinded', 'charmed', 'deafened', 'exhaustion', 'frightened', 'grappled',
  'incapacitated', 'invisible', 'paralyzed', 'petrified', 'poisoned', 'prone',
  'restrained', 'stunned', 'unconscious',
]);

/** Типы существ */
const CREATURE_TYPES: ReadonlySet<string> = new Set([
  'aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey',
  'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'undead',
]);

/** Состояния, названные в Foundry иначе */
const CONDITION_ALIASES: Readonly<Record<string, string>> = {
  diseased: '',
  exhausted: 'exhaustion',
};

/**
 * Проверяет тип урона.
 *
 * @param key - ключ Foundry
 * @returns true, если такой урон есть в VTTG
 */
export function isDamageType(key: string): key is DamageType {
  return DAMAGE_TYPES.has(key);
}

/**
 * Находит состояние.
 *
 * @param key - ключ Foundry
 * @returns ключ VTTG или undefined
 */
export function toCondition(key: string): string | undefined {
  const name = CONDITION_ALIASES[key] ?? key;

  return CONDITIONS.has(name) ? name : undefined;
}

/**
 * Находит тип существа; в старых паках он записан словами («Humanoid (elf)»).
 *
 * @param text - тип из Foundry
 * @returns ключ VTTG или undefined
 */
export function toCreatureType(text: string): string | undefined {
  return text
    .toLowerCase()
    .split(/[^a-z]+/)
    .map((word) => (word === 'monstrosities' ? 'monstrosity' : word.replace(/s$/, '')))
    .find((word) => CREATURE_TYPES.has(word));
}
