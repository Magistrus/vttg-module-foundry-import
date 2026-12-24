/**
 * Уровни сцены Foundry 14 → этажи VTTG.
 *
 * Базовый этаж VTTG всегда стоит на отметке 0, поэтому за него берётся
 * наземный уровень Foundry, а отметки остальных считаются от него.
 *
 * @module convert/floors
 */

import type { JsonRecord } from '@/util/json';

import { pickList, pickNumber, pickString, pickStrings } from '@/util/json';

/** Предел названия этажа в VTTG */
const FLOOR_NAME_LENGTH = 100;

/** Уровень сцены */
export interface SceneLevel {
  /** Id уровня Foundry */
  id: string;
  /** Название */
  name: string;
  /** Отметка пола относительно базового этажа */
  bottom: number;
  /** Отметка пола в самой Foundry */
  sourceBottom: number;
  /** Высота этажа; undefined — верх не задан */
  wallHeight?: number;
  /** Ссылка на картинку; '' — нет */
  background: string;
  /** Картинка, собранная при переносе: путь от папки мира */
  createdImage?: string;
  /** Крыша: видна снизу и прячется над теми, кто под ней */
  isRoof?: boolean;
  /** Станет ли базовым этажом */
  isBase: boolean;
}

/**
 * Читает уровни сцены.
 *
 * @param data - документ сцены
 * @returns уровни снизу вверх; пусто — сцена одноэтажная
 */
export function readLevels(data: JsonRecord): SceneLevel[] {
  const sources = pickList(data, 'levels')
    .map((level, index) => ({
      id: pickString(level, '_id'),
      name:
        pickString(level, 'name').trim().slice(0, FLOOR_NAME_LENGTH)
        || `Этаж ${index + 1}`,
      // Нет низа — уровень тянется от земли
      sourceBottom: pickNumber(level, 'elevation.bottom') ?? 0,
      top: pickNumber(level, 'elevation.top'),
      background: pickString(level, 'background.src'),
    }))
    .filter((level) => level.id !== '')
    .sort((left, right) => left.sourceBottom - right.sourceBottom);

  if (sources.length < 2) {
    return [];
  }

  return placeLevels(sources, pickString(data, 'initialLevel'));
}

/** Уровень до пересчёта отметок */
type LevelDraft = Pick<
  SceneLevel,
  'id' | 'name' | 'sourceBottom' | 'background' | 'isRoof'
> & { top?: number | undefined };

/**
 * Выбирает базовый этаж и отсчитывает от него остальные.
 *
 * @param sources - уровни снизу вверх
 * @param initialId - уровень, который сцена открывает первым
 * @returns уровни с отметками VTTG
 */
export function placeLevels(
  sources: readonly LevelDraft[],
  initialId: string,
): SceneLevel[] {
  const base =
    sources.find((level) => level.sourceBottom === 0)
    ?? sources.find((level) => level.id === initialId)
    ?? sources[0];

  return sources.map(({ top, ...level }) => ({
    ...level,
    bottom: level.sourceBottom - (base?.sourceBottom ?? 0),
    ...(top !== undefined && top > level.sourceBottom
      ? { wallHeight: top - level.sourceBottom }
      : {}),
    isBase: level.id === base?.id,
  }));
}

/**
 * Читает высоту объекта: до версии 12 её хранил модуль Levels.
 *
 * @param source - объект Foundry
 * @returns высота, 0 — на земле
 */
export function readElevation(source: unknown): number {
  return (
    pickNumber(source, 'elevation')
    || (pickNumber(source, 'flags.levels.rangeBottom') ?? 0)
  );
}

/**
 * Перечисляет уровни объекта снизу вверх.
 *
 * @param source - стена, свет или метка Foundry
 * @param levels - уровни сцены
 * @returns id уровней; объект без уровней стоит на всех
 */
export function listLevelIds(
  source: unknown,
  levels: readonly SceneLevel[],
): string[] {
  const own = new Set(pickStrings(source, 'levels'));
  const present = levels.filter((level) => own.has(level.id));

  return (present.length > 0 ? present : levels).map((level) => level.id);
}

/**
 * Находит единственный уровень точечного объекта: фишки, света, метки.
 *
 * @param source - объект Foundry
 * @param levels - уровни сцены
 * @returns id уровня; '' — сцена одноэтажная
 */
export function resolveLevelId(
  source: unknown,
  levels: readonly SceneLevel[],
): string {
  const own = new Set([
    pickString(source, 'level'),
    ...pickStrings(source, 'levels'),
  ]);

  const elevation = readElevation(source);

  const candidates = levels.some((level) => own.has(level.id))
    ? levels.filter((level) => own.has(level.id))
    : levels;

  // Самый верхний пол не выше объекта; ниже всех полов — самый нижний
  return (
    candidates.filter((level) => level.sourceBottom <= elevation).at(-1)?.id
    ?? candidates[0]?.id
    ?? ''
  );
}
