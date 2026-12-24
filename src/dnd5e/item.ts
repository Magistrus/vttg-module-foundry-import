/**
 * Предмет Foundry (dnd5e) → запись компендиума VTTG.
 *
 * @module dnd5e/item
 */

import type { JsonRecord } from '@/util/json';
import type { EntryBase, EntryContext, ItemEntry } from './types';

import { htmlToMarkdown } from '@/foundry/text';
import {
  isRecord,
  pick,
  pickNumber,
  pickString,
  pickStrings,
} from '@/util/json';
import {
  ABILITIES,
  ARMOR_CATEGORIES,
  EQUIPMENT_CATEGORIES,
  TOOL_CATEGORIES,
  toToolBaseType,
  toWeaponBaseType,
  WEAPON_PROPERTIES,
} from './keys';
import { readMechanics } from './mechanics';

/** Монеты */
const COINS: Readonly<Record<string, string>> = {
  pp: 'пм', gp: 'зм', ep: 'эм', sp: 'см', cp: 'мм',
};

/** Редкость: сравнение идёт без пробелов и регистра */
const RARITIES: Readonly<Record<string, string>> = {
  common: 'common',
  uncommon: 'uncommon',
  rare: 'rare',
  veryrare: 'very-rare',
  legendary: 'legendary',
  artifact: 'artifact',
};

/** Фунтов в килограмме */
const POUNDS_PER_KILOGRAM = 2;

/** Обычная досягаемость и досягаемость со свойством «reach» */
const REACH = 5;
const LONG_REACH = 10;

/** Виды предметов, которые становятся снаряжением */
const EQUIPMENT_TYPES: ReadonlySet<string> = new Set([
  'equipment', 'consumable', 'loot', 'backpack', 'container',
]);

/** Виды черт Foundry → виды особенностей VTTG */
const FEATURE_TYPES: Readonly<Record<string, string>> = {
  class: 'class',
  race: 'species',
  background: 'background',
  feat: 'feat',
};

/** Итог перевода предмета */
export interface ConvertedItem {
  /** Запись */
  entry: ItemEntry;
  /** Урон, оставшийся только в описании */
  skippedDamage: number;
}

/**
 * Достаёт данные документа: `system`, а до версии 10 — `data`.
 *
 * @param document - документ Foundry
 * @returns данные системы
 */
export function readSystem(document: JsonRecord): JsonRecord {
  const system = isRecord(document.system) ? document.system : document.data;

  return isRecord(system) ? system : {};
}

/**
 * Собирает поля, общие для всех записей.
 *
 * @param document - документ
 * @param description - описание, Markdown
 * @param context - окружение
 * @returns общие поля; `id` проставит сборщик пака
 */
export function buildEntryBase(
  document: JsonRecord,
  description: string,
  context: EntryContext,
): EntryBase {
  const name = pickString(document, 'name') || 'Без названия';

  return {
    id: '',
    name,
    // Название без кириллицы — уже английское: по нему строится ключ записи
    ...(/[а-яё]/i.test(name) ? {} : { nameEn: name }),
    description,
    sourceKey: context.sourceKey,
    isSRD: false,
    isReadOnly: true,
  };
}

/**
 * Читает свойства предмета в обеих формах: список и «ключ → да/нет».
 *
 * @param system - данные предмета
 * @returns ключи свойств Foundry
 */
export function readProperties(system: JsonRecord): string[] {
  const raw = system.properties;

  if (isRecord(raw)) {
    return Object.keys(raw).filter((key) => raw[key] === true);
  }

  return pickStrings(system, 'properties');
}

/**
 * Собирает стоимость строкой.
 *
 * @param system - данные предмета
 * @returns «15 зм» или ''
 */
function readCost(system: JsonRecord): string {
  const value = pickNumber(system, 'price.value', 'price');
  const coin = COINS[pickString(system, 'price.denomination')] ?? 'зм';

  return value ? `${value} ${coin}` : '';
}

/**
 * Читает вес в фунтах.
 *
 * @param system - данные предмета
 * @returns вес
 */
function readWeight(system: JsonRecord): number {
  const value = pickNumber(system, 'weight.value', 'weight') ?? 0;

  return pickString(system, 'weight.units') === 'kg'
    ? value * POUNDS_PER_KILOGRAM
    : value;
}

/**
 * Читает настройку на предмет.
 *
 * @param system - данные предмета
 * @returns вид настройки VTTG
 */
function readAttunement(system: JsonRecord): 'none' | 'required' | 'optional' {
  const raw = system.attunement;

  if (raw === 'optional') {
    return 'optional';
  }

  return raw === 1 || raw === 2 || raw === 'required' || raw === true
    ? 'required'
    : 'none';
}

/**
 * Собирает поля оружия.
 *
 * @param document - документ
 * @param system - данные предмета
 * @param description - описание
 * @returns поля и число непереведённых частей урона
 */
function buildWeaponFields(
  document: JsonRecord,
  system: JsonRecord,
  description: string,
): { fields: JsonRecord; skippedDamage: number } {
  const kind = pickString(system, 'type.value', 'weaponType');
  const properties = readProperties(system);
  const mechanics = readMechanics(system, description, { kind: 'weapon' });

  const isRanged =
    kind.endsWith('R') || (kind === 'siege' && mechanics.attack === 'ranged');

  const baseType = toWeaponBaseType(
    pickString(system, 'type.baseItem', 'baseItem'),
    pickString(document, 'name'),
  );

  const normal = pickNumber(system, 'range.value');
  const long = pickNumber(system, 'range.long');
  const isThrown = properties.includes('thr');
  const attackAbility = ABILITIES[mechanics.attackAbility];

  return {
    skippedDamage: mechanics.skippedDamage,
    fields: {
      ...(baseType ? { baseType } : {}),
      weaponCategory: kind.startsWith('martial') ? 'martial' : 'simple',
      rangeType: isRanged ? 'ranged' : 'melee',
      damageParts: mechanics.damageParts,
      weaponProperties: properties.flatMap(
        (property) => WEAPON_PROPERTIES[property] ?? [],
      ),
      reach:
        pickNumber(system, 'range.reach')
        || (properties.includes('rch') ? LONG_REACH : REACH),
      ...((isRanged || isThrown) && normal
        ? { range: { normal, ...(long ? { long } : {}) } }
        : {}),
      distanceUnit: pickString(system, 'range.units') === 'm' ? 'm' : 'ft',
      ...(pickString(system, 'mastery')
        ? { mastery: pickString(system, 'mastery') }
        : {}),
      proficiencyMode: 'auto',
      ...(attackAbility ? { attackAbility } : {}),
      ...(mechanics.attackBonus ? { attackBonus: mechanics.attackBonus } : {}),
      ...(mechanics.saveType
        ? { saveType: mechanics.saveType, saveEffect: mechanics.saveEffect }
        : {}),
    },
  };
}

/**
 * Собирает поля снаряжения.
 *
 * @param system - данные предмета
 * @param foundryType - вид предмета Foundry
 * @returns поля
 */
function buildEquipmentFields(
  system: JsonRecord,
  foundryType: string,
): JsonRecord {
  const kind = pickString(
    system,
    'type.value',
    'armor.type',
    'consumableType',
  );

  const category =
    EQUIPMENT_CATEGORIES[kind]
    ?? (foundryType === 'equipment' ? 'wondrous' : 'adventurer-equipment');

  if (foundryType !== 'equipment' || !ARMOR_CATEGORIES.has(category)) {
    return { equipmentCategory: category };
  }

  const properties = readProperties(system);

  return {
    equipmentCategory: category,
    baseArmorAC: pickNumber(system, 'armor.value') ?? 0,
    // Без своего предела действует предел категории
    maxDexBonus:
      pickNumber(system, 'armor.dex')
      ?? (category === 'medium' ? 2 : category === 'heavy' ? 0 : null),
    stealthDisadvantage:
      system.stealth === true || properties.includes('stealthDisadvantage'),
    strengthRequirement: pickNumber(system, 'strength') ?? 0,
  };
}

/**
 * Собирает поля инструмента.
 *
 * @param system - данные предмета
 * @returns поля
 */
function buildToolFields(system: JsonRecord): JsonRecord {
  const baseToolType = toToolBaseType(
    pickString(system, 'type.baseItem', 'baseItem'),
  );

  const toolAbility = ABILITIES[pickString(system, 'ability')];
  const toolBonus = pickNumber(system, 'bonus');

  return {
    toolCategory:
      TOOL_CATEGORIES[pickString(system, 'type.value', 'toolType')] ?? 'other',
    ...(baseToolType ? { baseToolType } : {}),
    ...(toolAbility ? { toolAbility } : {}),
    ...(toolBonus ? { toolBonus } : {}),
    toolProficiencyMode: 'auto',
  };
}

/**
 * Превращает предмет или черту.
 *
 * @param document - документ Item
 * @param context - окружение
 * @returns запись или undefined, если для такого вида записи в VTTG нет места
 */
export function convertItem(
  document: JsonRecord,
  context: EntryContext,
): ConvertedItem | undefined {
  const foundryType = pickString(document, 'type');
  const system = readSystem(document);

  const description = htmlToMarkdown(
    pickString(system, 'description.value'),
    context.resolveImage,
  );

  const properties = readProperties(system);
  const image = context.resolveImage(pickString(document, 'img'));
  const magicBonus = pickNumber(system, 'magicalBonus', 'armor.magicalBonus');
  const attunement = readAttunement(system);

  const rarity =
    RARITIES[pickString(system, 'rarity').toLowerCase().replace(/[^a-z]/g, '')];

  const envelope = {
    ...buildEntryBase(document, description, context),
    quantity: pickNumber(system, 'quantity') ?? 1,
    weight: readWeight(system),
    cost: readCost(system),
    rarity: rarity ?? 'none',
    equipped: false,
    ...(image ? { image } : {}),
  };

  if (foundryType === 'feat') {
    const kind = pickString(system, 'type.value');
    const requirements = pickString(system, 'requirements');

    return {
      skippedDamage: 0,
      entry: {
        ...envelope,
        type: 'feat',
        featureType: FEATURE_TYPES[kind] ?? (kind ? 'custom' : 'feat'),
        description: requirements
          ? [`*Требования: ${requirements}*`, description]
              .filter(Boolean)
              .join('\n\n')
          : description,
      },
    };
  }

  const magicFields = {
    isMagical:
      properties.includes('mgc')
      || attunement !== 'none'
      || Boolean(magicBonus)
      || (rarity !== undefined && rarity !== 'common'),
    magicAttunement: attunement,
    ...(magicBonus ? { magicBonus } : {}),
    ...(properties.includes('ada') ? { isAdamantine: true } : {}),
    ...(properties.includes('foc') ? { isFocus: true } : {}),
  };

  if (foundryType === 'weapon') {
    const weapon = buildWeaponFields(document, system, description);

    return {
      skippedDamage: weapon.skippedDamage,
      entry: { ...envelope, ...magicFields, ...weapon.fields, type: 'weapon' },
    };
  }

  if (foundryType === 'tool') {
    return {
      skippedDamage: 0,
      entry: {
        ...envelope,
        ...magicFields,
        ...buildToolFields(system),
        type: 'tool',
      },
    };
  }

  if (!EQUIPMENT_TYPES.has(foundryType)) {
    return undefined;
  }

  return {
    skippedDamage: 0,
    entry: {
      ...envelope,
      ...magicFields,
      ...buildEquipmentFields(system, foundryType),
      type: 'equipment',
    },
  };
}

/**
 * Проверяет, что предмет надет.
 *
 * @param document - документ Item
 * @returns true для надетого
 */
export function isEquipped(document: JsonRecord): boolean {
  return pick(readSystem(document), 'equipped') === true;
}
