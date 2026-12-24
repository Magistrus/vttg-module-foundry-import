/**
 * Существо Foundry (dnd5e, `npc`) → запись бестиария VTTG.
 *
 * Лист существа VTTG хранит готовые числа, а Foundry — слагаемые, поэтому
 * бонусы атак, сложности и урон здесь считаются по правилам dnd5e.
 *
 * @module dnd5e/creature
 */

import type { JsonRecord } from '@/util/json';
import type { FormulaOwner } from './formula';
import type {
  CreatureAction,
  CreatureEntry,
  EntryContext,
  SpellEntry,
} from './types';

import { htmlToMarkdown } from '@/foundry/text';
import {
  isRecord,
  pick,
  pickList,
  pickNumber,
  pickString,
  pickStrings,
} from '@/util/json';
import { claimUnique, slugify } from '@/util/slug';
import { abilityModifier } from './formula';
import { buildEntryBase, isEquipped, readProperties, readSystem } from './item';
import {
  ABILITIES,
  isDamageType,
  SIZES,
  SKILLS,
  toCondition,
  toCreatureType,
} from './keys';
import { readActivation, readMechanics } from './mechanics';
import { convertSpell } from './spell';

/** Подписи размеров для строки под именем */
const SIZE_LABELS: Readonly<Record<string, string>> = {
  tiny: 'Крошечный', small: 'Маленький', medium: 'Средний', large: 'Большой',
  huge: 'Огромный', gargantuan: 'Громадный',
};

/** Сторона фишки в клетках */
const TOKEN_SCALES: Readonly<Record<string, number>> = {
  tiny: 0.5, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4,
};

/** Подписи типов существ */
const TYPE_LABELS: Readonly<Record<string, string>> = {
  aberration: 'аберрация', beast: 'зверь', celestial: 'небожитель',
  construct: 'конструкт', dragon: 'дракон', elemental: 'элементаль',
  fey: 'фея', fiend: 'исчадие', giant: 'великан', humanoid: 'гуманоид',
  monstrosity: 'монстр', ooze: 'слизь', plant: 'растение', undead: 'нежить',
};

/** Подписи мировоззрений */
const ALIGNMENT_LABELS: Readonly<Record<string, string>> = {
  'lawful-good': 'законно-доброе', 'neutral-good': 'нейтрально-доброе',
  'chaotic-good': 'хаотично-доброе', 'lawful-neutral': 'законно-нейтральное',
  'true-neutral': 'нейтральное', 'chaotic-neutral': 'хаотично-нейтральное',
  'lawful-evil': 'законно-злое', 'neutral-evil': 'нейтрально-злое',
  'chaotic-evil': 'хаотично-злое', unaligned: 'без мировоззрения',
  any: 'любое мировоззрение',
};

/** Языки: система хранит русские подписи */
const LANGUAGES: Readonly<Record<string, string>> = {
  common: 'Общий', dwarvish: 'Дварфийский', elvish: 'Эльфийский',
  giant: 'Гигантский', gnomish: 'Гномский', goblin: 'Гоблинский',
  halfling: 'Полуросликовский', orc: 'Оркский', abyssal: 'Абиссальный',
  celestial: 'Небесный', deep: 'Глубинная речь', draconic: 'Драконий',
  infernal: 'Инфернальный', primordial: 'Первоязык', sylvan: 'Сильван',
  undercommon: 'Подземный', druidic: 'Друидический', cant: 'Язык воров',
};

/** Чувства */
const SENSE_LABELS: Readonly<Record<string, string>> = {
  darkvision: 'тёмное зрение',
  blindsight: 'слепое зрение',
  tremorsense: 'чувство вибрации',
  truesight: 'истинное зрение',
};

/** Периоды восстановления для подписи в названии */
const PERIOD_LABELS: Readonly<Record<string, string>> = {
  day: 'день',
  lr: 'долгий отдых',
  sr: 'короткий отдых',
};

/** Отношение фишки Foundry → VTTG; -2 — «скрытое» */
export const DISPOSITIONS: Readonly<
  Record<string, 'friendly' | 'neutral' | 'hostile'>
> = {
  '-2': 'neutral',
  '-1': 'hostile',
  0: 'neutral',
  1: 'friendly',
};

/** Виды предметов, которые у существа — просто вещи */
const GEAR_TYPES: ReadonlySet<string> = new Set([
  'equipment', 'consumable', 'loot', 'tool', 'backpack', 'container',
]);

/** Физический урон: от него бывает защита «кроме магического оружия» */
const PHYSICAL_DAMAGE: readonly string[] = [
  'bludgeoning', 'piercing', 'slashing',
];

/** Радиус обзора фишки, если чувств нет */
const DEFAULT_VISION_RANGE = 60;

/** Скорость, если она не указана */
const DEFAULT_SPEED = 30;

/** Предел значения характеристики */
const MAX_ABILITY_SCORE = 30;

/** Числа существа, от которых считаются его действия */
interface CreatureNumbers {
  /** Модификаторы по ключам Foundry */
  modifiers: Record<string, number>;
  /** Бонус мастерства */
  proficiency: number;
  /** Характеристика заклинаний, ключ Foundry; '' — нет */
  spellAbility: string;
  /** Сложность спасброска от заклинаний */
  spellSaveDC: number;
}

/** Итог перевода существа */
export interface ConvertedCreature {
  /** Запись */
  entry: CreatureEntry;
  /** Урон, оставшийся только в описании */
  skippedDamage: number;
}

/**
 * Приводит показатель опасности к строке листа.
 *
 * @param value - число Foundry (0,25)
 * @returns «1/4», «5»
 */
export function formatChallenge(value: number): string {
  return value > 0 && value < 1 ? `1/${Math.round(1 / value)}` : String(value);
}

/**
 * Считает бонус мастерства по опасности.
 *
 * @param challenge - показатель опасности
 * @returns бонус
 */
export function proficiencyFor(challenge: number): number {
  return 2 + Math.floor(Math.max(challenge - 1, 0) / 4);
}

/**
 * Находит мировоззрение в свободном тексте, английском или русском.
 *
 * @param text - мировоззрение Foundry
 * @returns ключ VTTG
 */
export function toAlignment(text: string): string {
  const lower = text.toLowerCase();

  if (!lower || /unaligned|без мировоззр/.test(lower)) {
    return 'unaligned';
  }

  if (/\bany\b|любо/.test(lower)) {
    return 'any';
  }

  const order = /lawful|закон|принцип/.test(lower)
    ? 'lawful'
    : /chaotic|хаот/.test(lower)
      ? 'chaotic'
      : 'neutral';

  const moral = /good|добр/.test(lower)
    ? 'good'
    : /evil|зл/.test(lower)
      ? 'evil'
      : 'neutral';

  return order === 'neutral' && moral === 'neutral'
    ? 'true-neutral'
    : `${order}-${moral}`;
}

/**
 * Делит описание на абзацы.
 *
 * @param text - Markdown
 * @returns абзацы
 */
function splitParagraphs(text: string): string[] {
  return text.split(/\n{2,}/).filter(Boolean);
}

/**
 * Считает числа, от которых зависят атаки.
 *
 * @param system - данные существа
 * @param challenge - показатель опасности
 * @returns модификаторы, мастерство и заклинания
 */
function readNumbers(system: JsonRecord, challenge: number): CreatureNumbers {
  const modifiers = Object.fromEntries(
    Object.keys(ABILITIES).map((key) => [
      key,
      abilityModifier(pickNumber(system, `abilities.${key}.value`) ?? 10),
    ]),
  );

  const proficiency = proficiencyFor(challenge);
  const spellAbility = pickString(system, 'attributes.spellcasting');

  return {
    modifiers,
    proficiency,
    spellAbility: spellAbility in ABILITIES ? spellAbility : '',
    spellSaveDC: 8 + proficiency + (modifiers[spellAbility] ?? 0),
  };
}

/**
 * Дописывает к названию перезарядку или число использований.
 *
 * @param name - название
 * @param system - данные предмета
 * @returns «Огненное дыхание (перезарядка 5–6)»
 */
function withUses(name: string, system: JsonRecord): string {
  // Авторы часто пишут то же самое в названии сами
  if (/\([^)]*\d[^)]*\)/.test(name)) {
    return name;
  }

  const recovery = pickList(system, 'uses.recovery');

  const rechargeRule = recovery.find(
    (entry) => pickString(entry, 'period') === 'recharge',
  );

  const recharge =
    pickNumber(system, 'recharge.value')
    ?? (rechargeRule ? (pickNumber(rechargeRule, 'formula') ?? 6) : undefined);

  if (recharge) {
    return recharge >= 6
      ? `${name} (перезарядка 6)`
      : `${name} (перезарядка ${recharge}–6)`;
  }

  const maximum = pickNumber(system, 'uses.max');

  const period =
    PERIOD_LABELS[pickString(system, 'uses.per')]
    ?? PERIOD_LABELS[pickString(recovery[0], 'period')];

  return maximum && period ? `${name} (${maximum}/${period})` : name;
}

/**
 * Находит сложность спасброска в тексте.
 *
 * @param text - описание
 * @returns число из «DC 15» или «Сл 15»
 */
function readStatedDC(text: string): number | undefined {
  const match = /(?:\bDC|Сл\.?|СЛ)\s*(\d+)/.exec(text);

  return match ? Number(match[1]) : undefined;
}

/**
 * Превращает предмет или черту существа в действие.
 *
 * @param document - документ Item
 * @param numbers - числа существа
 * @param context - окружение
 * @returns действие и число непереведённых частей урона
 */
function convertAction(
  document: JsonRecord,
  numbers: CreatureNumbers,
  context: EntryContext,
): { action: CreatureAction; skippedDamage: number } {
  const system = readSystem(document);
  const properties = readProperties(system);
  const isWeapon = pickString(document, 'type') === 'weapon';

  const description = htmlToMarkdown(
    pickString(system, 'description.value'),
    context.resolveImage,
  );

  /**
   * Читает механику с известным модификатором.
   *
   * @param modifier - модификатор атаки
   * @returns механика
   */
  const readWith = (modifier: number): ReturnType<typeof readMechanics> => {
    const owner: FormulaOwner = {
      kind: 'creature',
      modifier,
      modifiers: numbers.modifiers,
      proficiency: numbers.proficiency,
    };

    return readMechanics(system, description, owner);
  };

  // Модификатор зависит от вида атаки, а вид виден только из механики
  const draft = readWith(0);
  const strength = numbers.modifiers.str ?? 0;
  const dexterity = numbers.modifiers.dex ?? 0;
  const ownModifier = numbers.modifiers[draft.attackAbility];
  const isRanged = draft.attack === 'ranged';

  const defaultModifier =
    draft.isSpellAttack || (!draft.attack && !isWeapon)
      ? (numbers.modifiers[draft.saveScaling]
        ?? numbers.modifiers[numbers.spellAbility]
        ?? 0)
      : properties.includes('fin')
        ? Math.max(strength, dexterity)
        : isRanged && !properties.includes('thr')
          ? dexterity
          : strength;

  const modifier = ownModifier ?? defaultModifier;
  const mechanics = readWith(modifier);
  const magicBonus = pickNumber(system, 'magicalBonus') ?? 0;

  const isProficient = !(
    pick(system, 'proficient') === false || pick(system, 'proficient') === 0
  );

  const attackBonus = mechanics.attack
    ? mechanics.isFlatAttack
      ? (mechanics.attackBonus ?? 0)
      : modifier
        + (isProficient ? numbers.proficiency : 0)
        + (mechanics.attackBonus ?? 0)
        + magicBonus
    : undefined;

  const saveModifier = numbers.modifiers[mechanics.saveScaling];

  // «Фиксированная» сложность без числа — пробел в данных: значение есть только
  // в тексте, а посчитанное было бы выдумкой
  const saveDC =
    mechanics.saveDC
    ?? (mechanics.saveScaling === 'flat'
      ? readStatedDC(description)
      : saveModifier === undefined
        ? numbers.spellSaveDC
        : 8 + numbers.proficiency + saveModifier);

  const isMelee = mechanics.attack === 'melee';
  const normal = pickNumber(system, 'range.value');
  const long = pickNumber(system, 'range.long');
  const hasRange = Boolean(normal) && (!isMelee || properties.includes('thr'));

  // У старых паков досягаемость ближней атаки лежит в дальности
  const reach =
    pickNumber(system, 'range.reach')
    || (isMelee && !properties.includes('thr') ? normal : undefined)
    || (properties.includes('rch') ? 10 : 5);

  const name = pickString(document, 'name') || 'Без названия';

  return {
    skippedDamage: mechanics.skippedDamage,
    action: {
      name: withUses(name, system),
      description: splitParagraphs(description),
      ...(attackBonus !== undefined ? { attackBonus } : {}),
      ...(mechanics.damageParts.length > 0
        ? { damageParts: mechanics.damageParts }
        : {}),
      ...(mechanics.saveType
        ? {
            saveType: mechanics.saveType,
            ...(saveDC === undefined ? {} : { saveDC }),
            ...(mechanics.saveEffect
              ? { saveEffect: mechanics.saveEffect }
              : {}),
          }
        : {}),
      ...(mechanics.areaOfEffect
        ? { areaOfEffect: mechanics.areaOfEffect }
        : {}),
      ...(mechanics.attack
        ? {
            rangeType: mechanics.attack,
            distanceUnit:
              pickString(system, 'range.units') === 'm'
                ? ('m' as const)
                : ('ft' as const),
          }
        : {}),
      ...(isMelee ? { reach } : {}),
      ...(mechanics.attack && hasRange && normal
        ? { range: { normal, ...(long ? { long } : {}) } }
        : {}),
    },
  };
}

/**
 * Считает класс доспеха.
 *
 * @param system - данные существа
 * @param items - предметы
 * @param dexterity - модификатор ловкости
 * @returns число
 */
function readArmorClass(
  system: JsonRecord,
  items: readonly JsonRecord[],
  dexterity: number,
): number {
  const calculation = pickString(system, 'attributes.ac.calc');
  const flat = pickNumber(system, 'attributes.ac.flat');

  if (flat !== undefined && calculation !== 'default') {
    return flat;
  }

  const stored = pickNumber(system, 'attributes.ac.value');

  if (stored) {
    return stored;
  }

  let armor = 10 + dexterity;
  let shield = 0;

  for (const item of items) {
    const itemSystem = readSystem(item);
    const value = pickNumber(itemSystem, 'armor.value');
    const kind = pickString(itemSystem, 'type.value', 'armor.type');

    if (!value || !isEquipped(item) || pickString(item, 'type') !== 'equipment') {
      continue;
    }

    if (kind === 'shield') {
      shield = value;
    } else if (['light', 'medium', 'heavy', 'natural'].includes(kind)) {
      const limit =
        pickNumber(itemSystem, 'armor.dex')
        ?? (kind === 'medium' ? 2 : Infinity);

      // Тяжёлый доспех не учитывает ловкость, даже отрицательную
      armor = value + (kind === 'heavy' ? 0 : Math.min(dexterity, limit));
    }
  }

  return armor + shield;
}

/**
 * Собирает хиты.
 *
 * @param system - данные существа
 * @returns блок хитов листа
 */
function buildHitPoints(system: JsonRecord): JsonRecord {
  const maximum = Math.max(
    1,
    pickNumber(system, 'attributes.hp.max', 'attributes.hp.value') ?? 1,
  );

  const formula = pickString(system, 'attributes.hp.formula').replace(/\s/g, '');
  const match = /^(\d+)d(\d+)(?:([+-])(\d+))?$/i.exec(formula);
  const bonus = Number(match?.[4] ?? 0) * (match?.[3] === '-' ? -1 : 1);

  return {
    average: maximum,
    formula: match
      ? `${match[1]}к${match[2]}${match[4] ? ` ${match[3]} ${match[4]}` : ''}`
      : '',
    text: '',
    current: maximum,
    max: maximum,
    ...(match
      ? { hitDie: Number(match[2]), hitDiceCount: Number(match[1]), bonus }
      : {}),
  };
}

/**
 * Собирает скорости.
 *
 * @param system - данные существа
 * @returns блок движения листа
 */
function buildMovement(system: JsonRecord): JsonRecord {
  /**
   * Читает одну скорость.
   *
   * @param key - вид движения
   * @returns число или 0
   */
  const readSpeed = (key: string): number =>
    pickNumber(system, `attributes.movement.${key}`) ?? 0;

  const hasMovement = isRecord(pick(system, 'attributes.movement'));

  // До версии 1.0 скорость была строкой «30 ft.»
  const legacyWalk = Number.parseInt(
    pickString(system, 'attributes.speed.value'),
    10,
  );

  return {
    walk: hasMovement ? readSpeed('walk') : legacyWalk || DEFAULT_SPEED,
    swim: readSpeed('swim'),
    fly: readSpeed('fly'),
    climb: readSpeed('climb'),
    burrow: readSpeed('burrow'),
    hover: pick(system, 'attributes.movement.hover') === true,
    units:
      pickString(system, 'attributes.movement.units') === 'm' ? 'm' : 'ft',
  };
}

/**
 * Собирает защиты: известные ключи — в поля листа, остальное — текстом.
 *
 * Защиту «кроме магического оружия» ключом записать нельзя: лист применил бы
 * её ко всем атакам, поэтому она уходит в текст.
 *
 * @param system - данные существа
 * @returns блок защит и строки для черты «Защита»
 */
function buildDefenses(system: JsonRecord): {
  defenses: Record<string, string[]>;
  notes: string[];
} {
  const notes: string[] = [];

  /**
   * Читает один вид защиты от урона.
   *
   * @param key - `dr`, `di` или `dv`
   * @param label - подпись для текста
   * @returns ключи урона
   */
  function readDamageDefense(key: string, label: string): string[] {
    const values = pickStrings(system, `traits.${key}.value`);
    const hasBypass = pickStrings(system, `traits.${key}.bypasses`).length > 0;
    const isPartial = (value: string): boolean =>
      value === 'physical' || (hasBypass && PHYSICAL_DAMAGE.includes(value));

    const custom = pickString(system, `traits.${key}.custom`);

    if (values.some(isPartial)) {
      notes.push(
        `**${label}:** дробящий, колющий и рубящий урон от немагических атак`,
      );
    }

    if (custom) {
      notes.push(`**${label}:** ${custom}`);
    }

    return values.filter((value) => isDamageType(value) && !isPartial(value));
  }

  const conditions = pickStrings(system, 'traits.ci.value');
  const customConditions = pickString(system, 'traits.ci.custom');

  const defenses = {
    vulnerabilities: readDamageDefense('dv', 'Уязвимость'),
    resistances: readDamageDefense('dr', 'Сопротивление'),
    immunities: readDamageDefense('di', 'Иммунитет'),
    conditionImmunities: conditions.flatMap((key) => toCondition(key) ?? []),
  };

  if (customConditions) {
    notes.push(`**Иммунитет к состояниям:** ${customConditions}`);
  }

  return { defenses, notes };
}

/**
 * Читает дальность чувства.
 *
 * @param system - данные существа
 * @param key - чувство
 * @returns дальность или 0
 */
function readSense(system: JsonRecord, key: string): number {
  return (
    pickNumber(
      system,
      `attributes.senses.ranges.${key}`,
      `attributes.senses.${key}`,
    ) ?? 0
  );
}

/**
 * Собирает навыки листа.
 *
 * @param system - данные существа
 * @returns навык → степень владения
 */
function buildSkills(system: JsonRecord): Record<string, string> {
  const levels: Readonly<Record<string, string>> = {
    0.5: 'half',
    1: 'proficient',
    2: 'expertise',
  };

  return Object.fromEntries(
    Object.entries(SKILLS).flatMap(([key, name]) => {
      const level = levels[pickNumber(system, `skills.${key}.value`) ?? 0];

      return level ? [[name, level] as const] : [];
    }),
  );
}

/**
 * Решает, сколько раз существо творит заклинание.
 *
 * @param document - документ Item
 * @param system - данные существа
 * @returns использования листа
 */
function readSpellUses(
  document: JsonRecord,
  system: JsonRecord,
): { max: number; current: number; recovery: string } {
  const spell = readSystem(document);
  const level = pickNumber(spell, 'level') ?? 0;
  const mode = pickString(spell, 'preparation.mode', 'method');
  const own = pickNumber(spell, 'uses.max');

  const recovery =
    pickString(spell, 'uses.per')
    || pickString(pickList(spell, 'uses.recovery')[0], 'period');

  if (own) {
    return {
      max: own,
      current: own,
      recovery: recovery === 'sr' ? 'shortRest' : 'longRest',
    };
  }

  const slots =
    pickNumber(system, `spells.spell${level}.override`)
    || pickNumber(system, `spells.spell${level}.max`)
    || pickNumber(system, `spells.spell${level}.value`)
    || 0;

  return level === 0 || mode === 'atwill' || slots === 0
    ? { max: 0, current: 0, recovery: 'atWill' }
    : { max: slots, current: slots, recovery: 'longRest' };
}

/**
 * Превращает существо.
 *
 * @param document - документ Actor вида `npc`
 * @param context - окружение
 * @returns запись
 */
export function convertCreature(
  document: JsonRecord,
  context: EntryContext,
): ConvertedCreature {
  const system = readSystem(document);
  const items = pickList(document, 'items').filter(isRecord);
  const challenge = pickNumber(system, 'details.cr') ?? 0;
  const numbers = readNumbers(system, challenge);
  const { defenses, notes } = buildDefenses(system);

  const traits: CreatureAction[] = [];
  const actions: CreatureAction[] = [];
  const bonusActions: CreatureAction[] = [];
  const reactions: CreatureAction[] = [];
  const legendaryActions: CreatureAction[] = [];
  const lairActions: CreatureAction[] = [];
  const spells: SpellEntry[] = [];
  const spellIds = new Set<string>();
  const gear: string[] = [];
  let skippedDamage = 0;

  /** Список листа по виду активации Foundry */
  const listByActivation: Readonly<Record<string, CreatureAction[]>> = {
    action: actions,
    bonus: bonusActions,
    reaction: reactions,
    legendary: legendaryActions,
    lair: lairActions,
    mythic: legendaryActions,
  };

  for (const item of items) {
    const kind = pickString(item, 'type');

    if (kind === 'spell') {
      const spell = convertSpell(item, context, { kind: 'spell' });

      skippedDamage += spell.skippedDamage;

      spells.push({
        ...spell.entry,
        id: claimUnique(slugify(spell.entry.name) || 'spell', spellIds),
        uses: readSpellUses(item, system),
      });

      continue;
    }

    if (GEAR_TYPES.has(kind)) {
      const quantity = pickNumber(readSystem(item), 'quantity') ?? 1;
      const name = pickString(item, 'name');

      const isNatural =
        pickString(readSystem(item), 'type.value', 'armor.type') === 'natural';

      if (name && !isNatural) {
        gear.push(quantity > 1 ? `${name} (${quantity})` : name);
      }

      continue;
    }

    if (kind !== 'feat' && kind !== 'weapon') {
      continue;
    }

    const converted = convertAction(item, numbers, context);
    const activation = readActivation(readSystem(item)).type;

    const target =
      listByActivation[activation] ?? (kind === 'weapon' ? actions : traits);

    skippedDamage += converted.skippedDamage;
    target.push(converted.action);
  }

  if (notes.length > 0) {
    traits.push({ name: 'Защита', description: notes });
  }

  const size = SIZES[pickString(system, 'traits.size')] ?? 'medium';

  const rawType = pickString(
    system,
    'details.type.value',
    'details.type.custom',
    'details.type',
  );

  const type = toCreatureType(rawType) ?? 'humanoid';
  const subtype = pickString(system, 'details.type.subtype');
  const alignment = toAlignment(pickString(system, 'details.alignment'));

  const senses = Object.entries(SENSE_LABELS).flatMap(([key, label]) => {
    const range = readSense(system, key);

    return range ? [`${label} ${range} фт.`] : [];
  });

  const passivePerception =
    10
    + (numbers.modifiers.wis ?? 0)
    + Math.floor(
      numbers.proficiency * (pickNumber(system, 'skills.prc.value') ?? 0),
    );

  const customSenses = pickString(
    system,
    'attributes.senses.special',
    'traits.senses',
  );

  const languages = [
    ...pickStrings(system, 'traits.languages.value').map(
      (key) => LANGUAGES[key] ?? key,
    ),
    ...pickString(system, 'traits.languages.custom')
      .split(';')
      .map((text) => text.trim())
      .filter(Boolean),
  ];

  const biography = htmlToMarkdown(
    pickString(system, 'details.biography.value'),
    context.resolveImage,
  );

  const base = buildEntryBase(
    document,
    [biography, gear.length > 0 ? `**Снаряжение:** ${gear.join(', ')}` : '']
      .filter(Boolean)
      .join('\n\n'),
    context,
  );

  const imageUrl =
    [
      pickString(document, 'prototypeToken.texture.src', 'token.img'),
      pickString(document, 'img'),
    ]
      .map(context.resolveImage)
      .find((address) => address !== undefined) ?? '';

  const darkvision = readSense(system, 'darkvision');

  const visionRange = Math.max(
    DEFAULT_VISION_RANGE,
    ...Object.keys(SENSE_LABELS).map((key) => readSense(system, key)),
  );

  const environment =
    pickString(system, 'details.environment')
    || pickList(system, 'details.habitat.value')
      .map((entry) => pickString(entry, 'type'))
      .filter(Boolean)
      .join(', ');

  const spellAbility = ABILITIES[numbers.spellAbility];

  return {
    skippedDamage,
    entry: {
      ...base,
      type: 'creature',
      entityType: 'creature',
      autoSaves: true,
      header: `${SIZE_LABELS[size]} ${TYPE_LABELS[type]}, ${ALIGNMENT_LABELS[alignment]}`,
      token: {
        imageUrl,
        showName: true,
        disposition:
          DISPOSITIONS[
            pickString(
              document,
              'prototypeToken.disposition',
              'token.disposition',
            )
          ] ?? 'hostile',
        scale: TOKEN_SCALES[size] ?? 1,
        vision: { enabled: true, range: visionRange, darkvision, angle: 360 },
      },
      system: {
        size,
        type,
        subtype,
        alignment,
        armorClass: buildArmorClass(
          readArmorClass(system, items, numbers.modifiers.dex ?? 0),
        ),
        hitPoints: buildHitPoints(system),
        movement: buildMovement(system),
        abilities: Object.fromEntries(
          Object.entries(ABILITIES).map(([key, name]) => [
            name,
            Math.min(
              MAX_ABILITY_SCORE,
              Math.max(1, pickNumber(system, `abilities.${key}.value`) ?? 10),
            ),
          ]),
        ),
        challengeRating: formatChallenge(challenge),
        proficiencyBonus: numbers.proficiency,
        savingThrows: Object.entries(ABILITIES).flatMap(([key, name]) =>
          pickNumber(system, `abilities.${key}.proficient`) ? [name] : [],
        ),
        skills: buildSkills(system),
        defenses,
        senses: [
          ...senses,
          customSenses,
          `пассивная Внимательность ${passivePerception}`,
        ]
          .filter(Boolean)
          .join(', '),
        languages,
        environments: [],
        customEnvironments: environment,
        traits,
        actions,
        bonusActions,
        reactions,
        legendary: {
          count:
            legendaryActions.length > 0
              ? (pickNumber(system, 'resources.legact.max') || 3)
              : 0,
          actions: legendaryActions,
        },
        lair: {
          name: '',
          description: null,
          effects: lairActions,
          ending: null,
        },
        ...(spells.length > 0 && spellAbility
          ? {
              spellcasting: {
                ability: spellAbility,
                saveDC: numbers.spellSaveDC,
                attackBonus: numbers.spellSaveDC - 8,
              },
            }
          : {}),
      },
      ...(spells.length > 0 ? { spells } : {}),
    },
  };
}

/**
 * Собирает класс доспеха листа готовым числом.
 *
 * @param value - класс доспеха
 * @returns блок листа
 */
function buildArmorClass(value: number): JsonRecord {
  return { value, calculation: 'flat', formula: '', flat: value };
}
