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

/** Свойства оружия, которые знает VTTG */
export const WEAPON_PROPERTIES: Readonly<Record<string, string>> = {
  ada: 'adamantine',
  amm: 'ammunition',
  fin: 'finesse',
  hvy: 'heavy',
  lgt: 'light',
  lod: 'loading',
  mgc: 'magical',
  rch: 'reach',
  rel: 'reload',
  spc: 'special',
  thr: 'thrown',
  two: 'two-handed',
  ver: 'versatile',
};

/** Категории снаряжения */
export const EQUIPMENT_CATEGORIES: Readonly<Record<string, string>> = {
  light: 'light',
  medium: 'medium',
  heavy: 'heavy',
  shield: 'shield',
  clothing: 'clothing',
  trinket: 'trinket',
  ring: 'ring',
  wand: 'wand',
  rod: 'wand',
  wondrous: 'wondrous',
  vehicle: 'vehicle-equipment',
  food: 'food',
};

/** Категории, у которых есть класс доспеха */
export const ARMOR_CATEGORIES: ReadonlySet<string> = new Set([
  'light',
  'medium',
  'heavy',
  'shield',
]);

/** Базовые типы оружия системы VTTG */
const WEAPON_BASE_TYPES: readonly string[] = [
  'club', 'dagger', 'greatclub', 'handaxe', 'javelin', 'light-hammer', 'mace',
  'quarterstaff', 'sickle', 'spear', 'dart', 'shortbow', 'light-crossbow',
  'sling', 'battleaxe', 'flail', 'glaive', 'greataxe', 'greatsword', 'halberd',
  'lance', 'longsword', 'maul', 'morningstar', 'pike', 'rapier', 'scimitar',
  'shortsword', 'trident', 'war-pick', 'warhammer', 'whip', 'blowgun',
  'hand-crossbow', 'heavy-crossbow', 'longbow', 'musket', 'pistol',
];

/** Базовые типы инструментов: ключ Foundry → ключ VTTG */
const TOOL_BASE_TYPES: Readonly<Record<string, string>> = {
  disg: 'disguise-kit',
  forg: 'forgery-kit',
  herb: 'herbalism-kit',
  navg: 'navigators-tools',
  pois: 'poisoners-kit',
  thief: 'thieves-tools',
  dice: 'dice-set',
  chess: 'dragonchess-set',
  card: 'playing-card-set',
  bagpipes: 'bagpipes',
  drum: 'drum',
  dulcimer: 'dulcimer',
  flute: 'flute',
  lute: 'lute',
  lyre: 'lyre',
  horn: 'horn',
  panflute: 'pan-flute',
  shawm: 'shawm',
  viol: 'viol',
  tinker: 'tinkers-tools',
  weaver: 'weavers-tools',
  woodcarver: 'woodcarvers-tools',
};

/** Категории инструментов */
export const TOOL_CATEGORIES: Readonly<Record<string, string>> = {
  art: 'artisan',
  game: 'gaming',
  music: 'musical',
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

/**
 * Находит базовый тип оружия по ключу Foundry (`lightcrossbow`) или, если его
 * нет, по английскому названию («Longsword +1»).
 *
 * @param key - ключ Foundry
 * @param name - название предмета
 * @returns ключ VTTG или undefined
 */
export function toWeaponBaseType(key: string, name: string): string | undefined {
  const compactKey = key.toLowerCase().replace(/[^a-z]/g, '');

  const byKey = WEAPON_BASE_TYPES.find(
    (baseType) => baseType.replace('-', '') === compactKey,
  );

  if (byKey) {
    return byKey;
  }

  const words = ` ${name.toLowerCase().replace(/[^a-z]+/g, ' ')} `;

  return [...WEAPON_BASE_TYPES]
    .sort((left, right) => right.length - left.length)
    .find((baseType) => {
      const plain = baseType.replace('-', ' ');
      const reversed = plain.split(' ').reverse().join(' ');

      // «Crossbow, light» — так тоже пишут
      return words.includes(` ${plain} `) || words.includes(` ${reversed} `);
    });
}

/**
 * Находит базовый тип инструмента.
 *
 * @param key - ключ Foundry (`thief`, `smith`)
 * @returns ключ VTTG или undefined
 */
export function toToolBaseType(key: string): string | undefined {
  return TOOL_BASE_TYPES[key];
}
