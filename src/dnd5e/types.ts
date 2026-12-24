/**
 * Записи компендиума системы `dnd5e-2024` — цель конвертации.
 *
 * Описано ровно то, что модуль заполняет; остальное система достраивает сама.
 *
 * @module dnd5e/types
 */

/** Характеристика */
export type Ability =
  | 'strength'
  | 'dexterity'
  | 'constitution'
  | 'intelligence'
  | 'wisdom'
  | 'charisma';

/** Тип урона; `choice` — выбирает игрок */
export type DamageType =
  | 'slashing'
  | 'piercing'
  | 'bludgeoning'
  | 'fire'
  | 'cold'
  | 'lightning'
  | 'thunder'
  | 'poison'
  | 'acid'
  | 'necrotic'
  | 'radiant'
  | 'force'
  | 'psychic'
  | 'choice';

/** Часть урона или лечения (лечение — токен `@heal` в формуле) */
export interface DamagePart {
  /** Формула кубиками «к» */
  formula: string;
  /** Тип урона */
  type?: DamageType;
  /** Формула двумя руками */
  versatileFormula?: string;
}

/** Область воздействия */
export interface AreaOfEffect {
  /** Форма шаблона сцены */
  shape: 'circle' | 'cone' | 'ray' | 'rect' | 'cylinder';
  /** Радиус, длина или сторона */
  size: number;
  /** Ширина линии */
  width?: number;
  /** Высота цилиндра */
  height?: number;
  /** Единица */
  unit: 'ft' | 'm';
}

/** Спасбросок */
export type SaveType = 'none' | Ability;

/** Последствие успешного спасброска */
export type SaveEffect = 'half' | 'none';

/** Поля, общие для всех записей */
export interface EntryBase {
  /** Ключ записи; его выдаёт сборщик пака */
  id: string;
  /** Название */
  name: string;
  /** Английское название */
  nameEn?: string;
  /** Описание, Markdown */
  description: string;
  /** Ключ источника */
  sourceKey: string;
  /** Не из SRD */
  isSRD: false;
  /** В компендиуме не правится */
  isReadOnly: true;
}

/** Предмет, инструмент или черта */
export interface ItemEntry extends EntryBase {
  /** Вид записи */
  type: 'weapon' | 'equipment' | 'tool' | 'feat';
  /** Прочие поля системы */
  [field: string]: unknown;
}

/** Заклинание */
export interface SpellEntry extends EntryBase {
  /** Вид записи */
  type: 'spell';
  /** Круг */
  level: number;
  /** Прочие поля системы */
  [field: string]: unknown;
}

/** Действие, черта или реакция существа */
export interface CreatureAction {
  /** Название */
  name: string;
  /** Абзацы описания */
  description: string[];
  /** Плоский бонус атаки */
  attackBonus?: number;
  /** Урон */
  damageParts?: DamagePart[];
  /** Спасбросок цели */
  saveType?: SaveType;
  /** Сложность */
  saveDC?: number;
  /** Последствие успеха */
  saveEffect?: SaveEffect;
  /** Область */
  areaOfEffect?: AreaOfEffect;
  /** Досягаемость */
  reach?: number;
  /** Дальность */
  range?: { normal: number; long?: number };
  /** Единица расстояния */
  distanceUnit?: 'ft' | 'm';
  /** Ближняя или дальняя */
  rangeType?: 'melee' | 'ranged';
}

/** Существо */
export interface CreatureEntry extends EntryBase {
  /** Вид записи */
  type: 'creature';
  /** Прочие поля системы */
  [field: string]: unknown;
}

/** Любая запись */
export type Entry = ItemEntry | SpellEntry | CreatureEntry;

/** Общее окружение конвертации одного модуля */
export interface EntryContext {
  /** Ключ источника записей */
  sourceKey: string;
  /** Адрес картинки в готовом модуле; undefined — файла нет */
  resolveImage: (source: string) => string | undefined;
}
