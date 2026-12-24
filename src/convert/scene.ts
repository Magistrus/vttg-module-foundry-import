/**
 * Сцена Foundry → сцена VTTG: размер, сетка, стены, двери, свет, маркеры.
 *
 * Главная тонкость — начало координат. Foundry окружает карту полями
 * (`padding`) и считает координаты от угла ПОЛЕЙ, а VTTG — от угла картинки.
 * Поэтому из каждой точки вычитается ширина поля.
 *
 * Уровни сцены (Foundry 14) становятся этажами — см. `convert/floors`.
 *
 * @module convert/scene
 */

import type {
  DistanceUnit,
  VttgGridSettings,
  VttgLightInput,
  VttgWallInput,
  WallRestriction,
} from '@/types/vttg';
import type { JsonRecord } from '@/util/json';
import type { SceneLevel } from './floors';
import type { FloorPassage, FloorTile, ScenePoint } from './levelsModule';

import { DISPOSITIONS } from '@/dnd5e/creature';
import { pick, pickList, pickNumber, pickString } from '@/util/json';
import { listLevelIds, readLevels, resolveLevelId } from './floors';
import {
  placeModuleWall,
  readModuleLevels,
  readPassages,
} from './levelsModule';

/** Значения Foundry по умолчанию для полей, которых нет в документе */
const DEFAULT_GRID_SIZE = 100;
const DEFAULT_PADDING = 0.25;
const DEFAULT_WIDTH = 4000;
const DEFAULT_HEIGHT = 3000;
const DEFAULT_DISTANCE = 5;

/** Наибольшее поле, которое допускает Foundry */
const MAX_PADDING = 0.5;

/** Какую долю сцены должен занимать тайл, чтобы считаться картой */
const MAP_TILE_SHARE = 0.5;

/** Оформление линий — как у стен, нарисованных в редакторе VTTG */
const LINE_WIDTH = 4;

const LINE_COLORS: Readonly<Record<VttgWallInput['type'], string>> = {
  wall: '#FF0000',
  door: '#00AAFF',
  'secret-door': '#AA00FF',
  window: '#00FFFF',
  landscape: '#00FF00',
};

/** Цвет света, если в сцене он не задан */
const DEFAULT_LIGHT_COLOR = '#FFFFFF';

/** Сила света, если в сцене она не задана */
const DEFAULT_LIGHT_INTENSITY = 0.5;

/** Направление «вниз» — ноль поворота Foundry — в градусах VTTG */
const FOUNDRY_ZERO_DIRECTION = 90;

/**
 * Запреты стен. Числа 1 и 2 — форма до версии 9, десятки — нынешняя.
 */
const RESTRICTIONS: Readonly<Record<number, WallRestriction>> = {
  0: 'none',
  1: 'normal',
  2: 'limited',
  10: 'limited',
  20: 'normal',
  30: 'proximity',
  40: 'reverseProximity',
};

/** Единицы расстояния Foundry → VTTG */
const UNITS: Readonly<Record<string, DistanceUnit>> = {
  ft: 'ft', 'ft.': 'ft', feet: 'ft', foot: 'ft', 'фт': 'ft', 'фт.': 'ft',
  'футов': 'ft', m: 'm', 'm.': 'm', meter: 'm', meters: 'm', metre: 'm',
  metres: 'm', 'м': 'm', 'м.': 'm', mi: 'mi', 'mi.': 'mi', mile: 'mi',
  miles: 'mi', 'миль': 'mi', km: 'km', 'km.': 'km', 'км': 'km',
};

/** Маркер журнала на сцене */
export interface ScenePin {
  /** Id записи журнала Foundry */
  entryId: string;
  /** Id страницы записи; '' — запись целиком */
  pageId: string;
  /** X центра */
  x: number;
  /** Y центра */
  y: number;
  /** Уровень Foundry; '' — сцена одноэтажная */
  levelId: string;
}

/** Стена вместе с уровнями Foundry */
export interface SceneWall {
  /** Стена */
  wall: VttgWallInput;
  /** Уровни снизу вверх; пусто — сцена одноэтажная */
  levelIds: string[];
}

/** Свет вместе с уровнем Foundry */
export interface SceneLight {
  /** Источник */
  light: VttgLightInput;
  /** Уровень; '' — сцена одноэтажная */
  levelId: string;
}

/** Фишка на сцене */
export interface SceneToken {
  /** Id существа Foundry; '' — не указан */
  actorId: string;
  /** Имя фишки */
  name: string;
  /** X центра */
  x: number;
  /** Y центра */
  y: number;
  /** Скрыта от игроков */
  isHidden: boolean;
  /** Поворот картинки */
  rotation: number;
  /** Отношение */
  disposition?: 'friendly' | 'neutral' | 'hostile';
  /** Фишка самого существа, а не его копия */
  isLinked: boolean;
  /** Свой запас хитов копии */
  hitPoints?: number;
  /** Своя картинка */
  image: string;
  /** Уровень Foundry; '' — сцена одноэтажная */
  levelId: string;
}

/** Сцена, разобранная до загрузки фона */
export interface SceneSource {
  /** Документ */
  data: JsonRecord;
  /** Название */
  name: string;
  /** Размер карты в пикселях Foundry */
  width: number;
  /** Высота карты */
  height: number;
  /** Ссылка на фон; '' — фона нет */
  background: string;
  /** Угол картинки, если карта сложена из тайла, а не из фона */
  tileOrigin?: { x: number; y: number };
  /** Уровни снизу вверх; пусто — сцена одноэтажная */
  levels: SceneLevel[];
  /** Этажи сделал модуль Levels: их планы — тайлы (уровень → тайлы) */
  floorTiles?: Map<string, FloorTile[]>;
  /** Пропущено крон деревьев */
  crownCount: number;
}

/** Готовая геометрия сцены */
export interface SceneGeometry {
  /** Сетка */
  grid: Partial<VttgGridSettings>;
  /** Стены */
  walls: SceneWall[];
  /** Свет */
  lights: SceneLight[];
  /** Маркеры */
  pins: ScenePin[];
  /** Фишки */
  tokens: SceneToken[];
  /** Тайлы этажей Levels в пикселях сцены VTTG */
  floorTiles: Map<string, FloorTile[]>;
  /** Лестницы и лифты Levels */
  passages: FloorPassage[];
  /** Уровень тьмы 0–1 */
  darkness: number;
  /** Есть ли общий свет */
  hasGlobalLight: boolean;
  /** Нужно ли фишке зрение */
  needsVision: boolean;
  /** Что перенеслось не полностью */
  warnings: string[];
}

/**
 * Разбирает сцену.
 *
 * @param data - документ сцены
 * @returns размеры, название и фон
 */
export function readScene(data: JsonRecord): SceneSource {
  const ownLevels = readLevels(data);

  const moduleLevels =
    ownLevels.length === 0 ? readModuleLevels(data) : undefined;

  const levels = moduleLevels?.levels ?? ownLevels;
  const name = pickString(data, 'name') || 'Сцена без названия';

  const background =
    pickString(data, 'background.src', 'img')
    || (levels.find((level) => level.isBase)?.background ?? '')
    || pickString(pickList(data, 'levels')[0], 'background.src');

  const size = {
    width: pickNumber(data, 'width') || DEFAULT_WIDTH,
    height: pickNumber(data, 'height') || DEFAULT_HEIGHT,
  };

  const common = {
    data,
    name,
    levels,
    crownCount: moduleLevels?.crownCount ?? 0,
  };

  if (moduleLevels) {
    return { ...common, background, ...size, floorTiles: moduleLevels.tiles };
  }

  const tile = background ? undefined : findMapTile(data, size);

  return tile
    ? { ...common, ...tile }
    : { ...common, background, ...size };
}

/**
 * Ищет тайл, который служит картой: у части сцен фона нет, а план лежит
 * тайлами по этажам. Берётся самый нижний из крупных.
 *
 * @param data - документ сцены
 * @param size - размер сцены
 * @param size.width - ширина
 * @param size.height - высота
 * @returns фон и размер по тайлу или undefined
 */
function findMapTile(
  data: JsonRecord,
  size: { width: number; height: number },
): Pick<SceneSource, 'background' | 'width' | 'height' | 'tileOrigin'> | undefined {
  const candidates = pickList(data, 'tiles').flatMap((tile) => {
    const background = pickString(tile, 'texture.src', 'img');
    const width = pickNumber(tile, 'width') ?? 0;
    const height = pickNumber(tile, 'height') ?? 0;

    const isMap =
      background !== ''
      && pick(tile, 'hidden') !== true
      && (pickNumber(tile, 'rotation') ?? 0) % 360 === 0
      && width * height >= size.width * size.height * MAP_TILE_SHARE;

    return isMap
      ? [
          {
            elevation: pickNumber(tile, 'elevation') ?? 0,
            source: {
              background,
              width,
              height,
              tileOrigin: {
                x: pickNumber(tile, 'x') ?? 0,
                y: pickNumber(tile, 'y') ?? 0,
              },
            },
          },
        ]
      : [];
  });

  return candidates.sort((left, right) => left.elevation - right.elevation)[0]
    ?.source;
}

/**
 * Приводит цвет к `#RRGGBB`.
 *
 * @param raw - цвет Foundry: строка, число или null
 * @returns цвет
 */
export function normalizeColor(raw: unknown): string {
  if (typeof raw === 'number' && raw >= 0 && raw <= 0xffffff) {
    return `#${Math.round(raw).toString(16).padStart(6, '0').toUpperCase()}`;
  }

  const hex = typeof raw === 'string' ? raw.trim().replace(/^#/, '') : '';

  return /^[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(hex)
    ? `#${hex.slice(0, 6).toUpperCase()}`
    : DEFAULT_LIGHT_COLOR;
}

/**
 * Округляет до сотых.
 *
 * @param value - число
 * @returns округлённое число
 */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Ограничивает число отрезком 0–1.
 *
 * @param value - число
 * @returns число от 0 до 1
 */
function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Читает запрет стены.
 *
 * @param wall - стена
 * @param fields - поля по убыванию приоритета
 * @returns запрет; без поля — обычный, как в Foundry
 */
function readRestriction(wall: unknown, ...fields: string[]): WallRestriction {
  return RESTRICTIONS[pickNumber(wall, ...fields) ?? 20] ?? 'normal';
}

/**
 * Решает, чем стена станет в VTTG.
 *
 * @param door - вид двери Foundry
 * @param vision - запрет зрения
 * @param movement - запрет движения
 * @returns вид линии
 */
function resolveWallType(
  door: number,
  vision: WallRestriction,
  movement: WallRestriction,
): VttgWallInput['type'] {
  if (door === 1) {
    return 'door';
  }

  if (door === 2) {
    return 'secret-door';
  }

  if (vision === 'limited') {
    return 'landscape';
  }

  return movement !== 'none' && vision !== 'normal' ? 'window' : 'wall';
}

/**
 * Превращает стену.
 *
 * @param wall - стена Foundry
 * @param toX - пересчёт X
 * @param toY - пересчёт Y
 * @returns стена VTTG или undefined для вырожденной
 */
function convertWall(
  wall: unknown,
  toX: (value: number) => number,
  toY: (value: number) => number,
): VttgWallInput | undefined {
  const [startX, startY, endX, endY] = pickList(wall, 'c').map(Number);

  if (
    startX === undefined
    || startY === undefined
    || endX === undefined
    || endY === undefined
    || ![startX, startY, endX, endY].every(Number.isFinite)
    || (startX === endX && startY === endY)
  ) {
    return undefined;
  }

  const door = pickNumber(wall, 'door') ?? 0;
  const doorState = pickNumber(wall, 'ds') ?? 0;
  const movement = readRestriction(wall, 'move');
  const vision = readRestriction(wall, 'sight', 'sense');
  // До версии 9 отдельного запрета света не было: свет вёл себя как зрение.
  const light = readRestriction(wall, 'light', 'sight', 'sense');
  const sound = readRestriction(wall, 'sound');
  const visionThreshold = pickNumber(wall, 'threshold.sight');
  const lightThreshold = pickNumber(wall, 'threshold.light');
  const type = resolveWallType(door, vision, movement);

  return {
    type,
    points: [toX(startX), toY(startY), toX(endX), toY(endY)],
    color: LINE_COLORS[type],
    width: LINE_WIDTH,
    adminOnly: true,
    movement,
    vision,
    light,
    sound,
    blocksMovement: movement !== 'none',
    blocksVision: vision === 'normal' || vision === 'limited',
    blocksLight: light === 'normal' || light === 'limited',
    ...(door > 0
      ? {
          doorState: doorState === 1 ? 'open' : 'closed',
          isLocked: doorState === 2,
        }
      : {}),
    ...(visionThreshold ? { visionProximityThreshold: visionThreshold } : {}),
    ...(lightThreshold ? { lightProximityThreshold: lightThreshold } : {}),
    ...(pick(wall, 'threshold.attenuation') === true
      ? { attenuation: true }
      : {}),
  };
}

/**
 * Определяет форму клетки.
 *
 * @param gridType - вид сетки Foundry
 * @returns форма клетки VTTG
 */
function resolveGridShape(gridType: number): VttgGridSettings['shape'] {
  if (gridType === 0) {
    return 'none';
  }

  if (gridType === 2 || gridType === 3) {
    return 'hexPointy';
  }

  return gridType >= 4 ? 'hexFlat' : 'square';
}

/**
 * Пересчитывает сцену под размер загруженного фона.
 *
 * @param scene - сцена
 * @param target - размер сцены VTTG (реальный размер картинки)
 * @param target.width - ширина
 * @param target.height - высота
 * @returns геометрия
 */
export function convertScene(
  scene: SceneSource,
  target: { width: number; height: number },
): SceneGeometry {
  const { data } = scene;
  const warnings: string[] = [];

  // До версии 10 сетка лежала прямо в сцене: `grid` — число, `gridType` рядом.
  const gridSize =
    pickNumber(data, 'grid.size', 'grid') || DEFAULT_GRID_SIZE;

  const gridType = pickNumber(data, 'grid.type', 'gridType') ?? 1;

  const distance =
    pickNumber(data, 'grid.distance', 'gridDistance') || DEFAULT_DISTANCE;

  const units = UNITS[pickString(data, 'grid.units', 'gridUnits').toLowerCase()];

  const padding = Math.min(
    MAX_PADDING,
    Math.max(0, pickNumber(data, 'padding') ?? DEFAULT_PADDING),
  );

  // Поле — целое число клеток. Сдвиг фона (`offset`, раньше `shift`) двигает
  // картинку относительно сетки.
  const originX = scene.tileOrigin?.x
    ?? Math.ceil((padding * scene.width) / gridSize) * gridSize
    - (pickNumber(data, 'background.offsetX', 'shiftX') ?? 0);

  const originY = scene.tileOrigin?.y
    ?? Math.ceil((padding * scene.height) / gridSize) * gridSize
    - (pickNumber(data, 'background.offsetY', 'shiftY') ?? 0);

  const scaleX = target.width / scene.width;
  const scaleY = target.height / scene.height;
  const cellSize = gridSize * scaleX;

  /**
   * Переводит X в координаты сцены VTTG.
   *
   * @param value - X Foundry
   * @returns X VTTG
   */
  const toX = (value: number): number => round((value - originX) * scaleX);

  /**
   * Переводит Y в координаты сцены VTTG.
   *
   * @param value - Y Foundry
   * @returns Y VTTG
   */
  const toY = (value: number): number => round((value - originY) * scaleY);

  /**
   * Приводит смещение сетки к отрезку одной клетки.
   *
   * @param origin - начало картинки в координатах Foundry
   * @param scale - масштаб
   * @returns смещение в пикселях VTTG
   */
  const toGridOffset = (origin: number, scale: number): number =>
    round((((-origin % gridSize) + gridSize) % gridSize) * scale);

  const shape = resolveGridShape(gridType);

  if (shape.startsWith('hex')) {
    warnings.push(
      'гексагональная сетка: проверьте её размер и сдвиг, а с ними — стены',
    );
  }

  if (!units && pickString(data, 'grid.units', 'gridUnits')) {
    warnings.push(
      `единица «${pickString(data, 'grid.units', 'gridUnits')}» неизвестна — взята единица мира`,
    );
  }

  const sourceWalls = pickList(data, 'walls');

  const walls = sourceWalls.flatMap((source): SceneWall[] => {
    const wall = convertWall(source, toX, toY);

    if (!wall || !scene.floorTiles) {
      return wall
        ? [{ wall, levelIds: listLevelIds(source, scene.levels) }]
        : [];
    }

    const { levelIds, ...heights } = placeModuleWall(source, scene.levels);

    return [{ wall: { ...wall, ...heights }, levelIds }];
  });

  const oneWayCount = sourceWalls.filter((wall) =>
    Boolean(pickNumber(wall, 'dir')),
  ).length;

  if (oneWayCount > 0) {
    warnings.push(
      `односторонних стен: ${oneWayCount} — в VTTG они закрывают с обеих сторон`,
    );
  }

  const { lights, darknessSourceCount } = convertLights(
    scene,
    toX,
    toY,
    cellSize / distance,
  );

  if (darknessSourceCount > 0) {
    warnings.push(
      `источников тьмы: ${darknessSourceCount} — в VTTG таких нет, пропущены`,
    );
  }

  if (pickList(data, 'levels').some((level) => pickString(level, 'foreground.src'))) {
    warnings.push('верхний слой карты (крыши, кроны) не перенесён');
  }

  if (scene.tileOrigin) {
    warnings.push('фона у сцены нет — картой стал самый нижний крупный тайл');
  }

  if (
    scene.levels.length === 0
    && pickList(data, 'flags.levels.sceneLevels').length > 1
  ) {
    warnings.push(
      'у этажей модуля Levels нет планов-тайлов — стены и свет всех этажей собраны на одном, лишнее удалите',
    );
  }

  if (scene.crownCount > 0) {
    warnings.push(
      `крон деревьев: ${scene.crownCount} — не перенесены`,
    );
  }

  /**
   * Переводит точку в координаты сцены VTTG.
   *
   * @param point - точка Foundry
   * @returns точка VTTG
   */
  const toPoint = (point: ScenePoint): ScenePoint => ({
    x: toX(point.x),
    y: toY(point.y),
  });

  const globalLight = pick(data, 'environment.globalLight.enabled')
    ?? pick(data, 'globalLight');

  const darkness = clampUnit(
    pickNumber(data, 'environment.darknessLevel', 'darkness') ?? 0,
  );

  const globalLimit = pickNumber(
    data,
    'environment.globalLight.darkness.max',
    'globalLightThreshold',
  );

  return {
    grid: {
      type: 'custom',
      shape,
      cellSize: round(cellSize),
      visible: (pickNumber(data, 'grid.alpha', 'gridAlpha') ?? 1) > 0,
      offsetX: toGridOffset(originX, scaleX),
      offsetY: toGridOffset(originY, scaleY),
      // Размер клетки без знакомой единицы ничего не значит: 1 «зона» ≠ 1 фут
      ...(units ? { scale: distance, units } : {}),
    },
    walls,
    lights,
    pins: pickList(data, 'notes').flatMap((note): ScenePin[] => {
      const entryId = pickString(note, 'entryId');
      const x = pickNumber(note, 'x');
      const y = pickNumber(note, 'y');

      return entryId && x !== undefined && y !== undefined
        ? [
            {
              entryId,
              pageId: pickString(note, 'pageId'),
              x: toX(x),
              y: toY(y),
              levelId: resolveLevelId(note, scene.levels),
            },
          ]
        : [];
    }),
    tokens: pickList(data, 'tokens').flatMap(
      (token) => convertToken(token, gridSize, toX, toY, scene.levels) ?? [],
    ),
    floorTiles: new Map(
      [...(scene.floorTiles ?? [])].map(([levelId, tiles]) => [
        levelId,
        tiles.map((tile) => ({
          ...tile,
          ...toPoint(tile),
          width: tile.width * scaleX,
          height: tile.height * scaleY,
        })),
      ]),
    ),
    passages: scene.floorTiles
      ? readPassages(data, scene.levels).map((passage) => ({
          ...passage,
          points: passage.points.map(toPoint),
        }))
      : [],
    darkness,
    hasGlobalLight:
      globalLight === true
      && (globalLimit === undefined || darkness <= globalLimit),
    needsVision: pick(data, 'tokenVision') !== false,
    warnings,
  };
}

/**
 * Превращает фишку.
 *
 * @param token - фишка Foundry
 * @param gridSize - клетка сцены Foundry
 * @param toX - пересчёт X
 * @param toY - пересчёт Y
 * @param levels - уровни сцены
 * @returns фишка или undefined, если у неё нет координат
 */
function convertToken(
  token: unknown,
  gridSize: number,
  toX: (value: number) => number,
  toY: (value: number) => number,
  levels: readonly SceneLevel[],
): SceneToken | undefined {
  const x = pickNumber(token, 'x');
  const y = pickNumber(token, 'y');

  if (x === undefined || y === undefined) {
    return undefined;
  }

  // Foundry хранит угол фишки, VTTG ждёт центр; размер — в клетках
  const width = (pickNumber(token, 'width') || 1) * gridSize;
  const height = (pickNumber(token, 'height') || 1) * gridSize;

  // Правки отдельной фишки: `delta`, до версии 11 — `actorData`
  const hitPoints = pickNumber(
    token,
    'delta.system.attributes.hp.max',
    'actorData.system.attributes.hp.max',
    'actorData.data.attributes.hp.max',
  );

  const disposition = DISPOSITIONS[pickString(token, 'disposition')];

  return {
    actorId: pickString(token, 'actorId'),
    name: pickString(token, 'name'),
    x: toX(x + width / 2),
    y: toY(y + height / 2),
    isHidden: pick(token, 'hidden') === true,
    rotation:
      pick(token, 'lockRotation') === true
        ? 0
        : (((pickNumber(token, 'rotation') ?? 0) % 360) + 360) % 360,
    ...(disposition ? { disposition } : {}),
    isLinked: pick(token, 'actorLink') === true,
    ...(hitPoints && hitPoints > 0 ? { hitPoints } : {}),
    image: pickString(token, 'texture.src', 'img'),
    levelId: resolveLevelId(token, levels),
  };
}

/**
 * Превращает источники света.
 *
 * @param scene - сцена
 * @param toX - пересчёт X
 * @param toY - пересчёт Y
 * @param pixelsPerUnit - пикселей сцены на единицу расстояния
 * @returns свет и число пропущенных источников тьмы
 */
function convertLights(
  scene: SceneSource,
  toX: (value: number) => number,
  toY: (value: number) => number,
  pixelsPerUnit: number,
): { lights: SceneLight[]; darknessSourceCount: number } {
  const lights: SceneLight[] = [];
  let darknessSourceCount = 0;

  for (const light of pickList(scene.data, 'lights')) {
    const x = pickNumber(light, 'x');
    const y = pickNumber(light, 'y');
    const dim = pickNumber(light, 'config.dim', 'dim') ?? 0;
    const bright = pickNumber(light, 'config.bright', 'bright') ?? 0;

    if (x === undefined || y === undefined) {
      continue;
    }

    // Тьма — отдельный признак, раньше — отрицательная яркость или радиус.
    if (
      pick(light, 'config.negative') === true
      || (pickNumber(light, 'config.luminosity') ?? 0) < 0
      || dim < 0
      || bright < 0
    ) {
      darknessSourceCount++;

      continue;
    }

    const radius = Math.max(dim, bright);

    if (radius === 0) {
      continue;
    }

    const angle = pickNumber(light, 'config.angle', 'angle') || 360;
    const rotation = pickNumber(light, 'rotation') ?? 0;

    lights.push({
      levelId: resolveLevelId(light, scene.levels),
      light: {
        x: toX(x),
        y: toY(y),
        brightRadius: round(bright * pixelsPerUnit),
        dimRadius: round(radius * pixelsPerUnit),
        intensity:
          clampUnit(
            pickNumber(light, 'config.alpha', 'tintAlpha')
              ?? DEFAULT_LIGHT_INTENSITY,
          ) || DEFAULT_LIGHT_INTENSITY,
        color: normalizeColor(
          pick(light, 'config.color') ?? pick(light, 'tintColor'),
        ),
        angle,
        rotation: angle >= 360 ? 0 : (rotation + FOUNDRY_ZERO_DIRECTION) % 360,
        enabled: pick(light, 'hidden') !== true,
        darknessActivation: {
          min: clampUnit(
            pickNumber(light, 'config.darkness.min', 'darknessThreshold') ?? 0,
          ),
          max: clampUnit(pickNumber(light, 'config.darkness.max') ?? 1),
        },
      },
    });
  }

  return { lights, darknessSourceCount };
}
