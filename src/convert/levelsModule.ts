/**
 * Этажи, сделанные модулем Levels (Foundry до версии 14).
 *
 * Своих уровней у сцены тогда не было: планы этажей лежат тайлами на разной
 * высоте, у стен высоту хранит модуль Wall Height, а лестницы — рисунки с
 * особым флагом. Отсюда собираются такие же уровни, как в версии 14.
 *
 * @module convert/levelsModule
 */

import type { JsonRecord } from '@/util/json';
import type { SceneLevel } from './floors';

import { pick, pickList, pickNumber, pickString } from '@/util/json';
import { placeLevels, readElevation } from './floors';

/** Виды рисунков Levels: лестницы (обычная, только вниз, только вверх) */
const STAIR_MODES = new Set([2, 21, 22]);

/** Вид рисунка Levels: лифт */
const ELEVATOR_MODE = 3;

/** Имена файлов с крышами */
const ROOF_NAME = /roof|крыш/i;

/** Имена файлов с кронами; `street` сюда не попадает */
const CROWN_NAME = /(?<!s)tree|canopy|foliage|leaves|дерев|крон/i;

/** Id уровня крыш */
const ROOF_LEVEL_ID = 'levels:roof';

/** Сторон у многоугольника вместо эллипса */
const ELLIPSE_POINTS = 24;

/** Точка сцены */
export interface ScenePoint {
  /** X */
  x: number;
  /** Y */
  y: number;
}

/** Картинка этажа в координатах сцены */
export interface FloorTile {
  /** Ссылка Foundry */
  reference: string;
  /** X левого верхнего угла до поворота */
  x: number;
  /** Y левого верхнего угла до поворота */
  y: number;
  /** Ширина */
  width: number;
  /** Высота */
  height: number;
  /** Поворот вокруг середины, градусы */
  rotation: number;
  /** Отражена ли по горизонтали */
  isMirroredX: boolean;
  /** Отражена ли по вертикали */
  isMirroredY: boolean;
  /** Непрозрачность 0–1 */
  alpha: number;
}

/** Переход между этажами: два этажа — подъём, больше или лифт — остановки */
export interface FloorPassage {
  /** Вид постройки VTTG */
  kind: 'climb' | 'elevator';
  /** Уровни снизу вверх */
  levelIds: string[];
  /** Контур */
  points: ScenePoint[];
}

/** Место стены по высоте */
export interface WallPlacement {
  /** Уровни снизу вверх */
  levelIds: string[];
  /** Верх стены, которая ниже этажа, — от пола */
  height?: number;
  /** Зазор под стеной */
  bottomOffset?: number;
}

/** Уровни и картинки этажей */
export interface ModuleLevels {
  /** Уровни снизу вверх */
  levels: SceneLevel[];
  /** Уровень → его тайлы снизу вверх */
  tiles: Map<string, FloorTile[]>;
  /** Сколько крон деревьев над последним этажом пропущено */
  crownCount: number;
}

/**
 * Собирает этажи из тайлов и списка этажей Levels.
 *
 * Список бывает черновым: несколько строк с одним низом и разным верхом.
 * Этажом считается каждый отдельный низ, на котором есть хотя бы одна
 * картинка: пустой пол закрыл бы собой нижний.
 *
 * @param data - документ сцены
 * @returns этажи или undefined, если сцена сделана без Levels
 */
export function readModuleLevels(data: JsonRecord): ModuleLevels | undefined {
  const rows = pickList(data, 'flags.levels.sceneLevels').flatMap((entry) => {
    // Строка — список [низ, верх, название]; поля читаются по номерам
    const row = Array.isArray(entry) ? { ...entry } : entry;
    const bottom = pickNumber(row, '0');
    const top = pickNumber(row, '1');

    return bottom === undefined
      ? []
      : [{ bottom, top: top ?? bottom, name: pickString(row, '2').trim() }];
  });

  const bottoms = [...new Set(rows.map((row) => row.bottom))].sort(
    (left, right) => left - right,
  );

  if (bottoms.length === 0) {
    return undefined;
  }

  const ceiling = Math.max(...rows.map((row) => row.top));

  // Наземный этаж есть всегда: на нём фон самой сцены
  const ground = bottoms.includes(0)
    ? 0
    : (bottoms.find((bottom) => bottom > 0) ?? Math.max(...bottoms));

  const tilesByBottom = new Map<number, Array<{ order: number; tile: FloorTile }>>();
  const roofs: Array<{ order: number; tile: FloorTile }> = [];
  const lowRoofs: typeof roofs = [];
  let roofBottom = Number.POSITIVE_INFINITY;
  let crownCount = 0;

  for (const source of pickList(data, 'tiles')) {
    const elevation = readElevation(source);
    const tile = readTile(source);
    const bottom = bottoms.filter((entry) => entry <= elevation).at(-1);

    if (!tile) {
      continue;
    }

    // Порядок наложения: сначала высота, потом слой
    const entry = {
      order: elevation * 1e6 + (pickNumber(source, 'sort', 'z') ?? 0),
      tile,
    };

    // Верх пишут и включительно (0–9), и до следующего пола (0–10)
    const isAboveFloors =
      elevation > ceiling
      || (elevation === ceiling && !bottoms.includes(elevation));

    if (isAboveFloors) {
      if (isCrown(source, tile)) {
        crownCount++;
      } else {
        roofs.push(entry);
        roofBottom = Math.min(roofBottom, elevation);
      }

      continue;
    }

    // Навес пониже: на плане своего этажа он нужен, но виден и с земли
    if (
      elevation > ground
      && ROOF_NAME.test(tile.reference)
      && pickNumber(source, 'flags.levels.rangeTop') === undefined
    ) {
      lowRoofs.push(entry);
    }

    if (bottom !== undefined) {
      const entries = tilesByBottom.get(bottom) ?? [];

      entries.push(entry);
      tilesByBottom.set(bottom, entries);
    }
  }

  const used = bottoms.filter(
    (bottom) => bottom === ground || tilesByBottom.has(bottom),
  );

  if (used.length + Math.min(1, roofs.length) < 2) {
    return undefined;
  }

  const groundIndex = used.indexOf(ground);

  const floors = used.map((bottom, index) => {
      const own = rows.filter((row) => row.bottom === bottom);
      const next = used[index + 1];
      const previous = used[index - 1];
      const ownHeight = Math.max(...own.map((row) => row.top)) - bottom;

      return {
        id: `levels:${bottom}`,
        name:
          own.map((row) => row.name).find(Boolean)
          ?? (index < groundIndex
            ? 'Подвал'
            : `${index - groundIndex + 1}-й этаж`),
        sourceBottom: bottom,
        // Levels пишет верх включительно (0–9, 10–19), VTTG — до пола
        // следующего; у последнего этажа высота не меньше, чем у соседа
        top:
          next
          ?? (roofs.length > 0 ? roofBottom : undefined)
          ?? bottom
            + Math.max(ownHeight, previous === undefined ? 0 : bottom - previous),
        background: '',
      };
    });

  const topFloor = used.at(-1) ?? ground;

  const levels = placeLevels(
    roofs.length > 0
      ? [
          ...floors,
          {
            id: ROOF_LEVEL_ID,
            name: 'Крыша',
            sourceBottom: roofBottom,
            top: roofBottom + Math.max(1, roofBottom - topFloor),
            background: '',
            isRoof: true,
          },
        ]
      : floors,
    '',
  );

  /**
   * Раскладывает тайлы по порядку наложения.
   *
   * @param entries - тайлы с порядком
   * @returns тайлы снизу вверх
   */
  const sortTiles = (entries: typeof roofs): FloorTile[] =>
    entries
      .sort((left, right) => left.order - right.order)
      .map((entry) => entry.tile);

  return {
    levels,
    crownCount,
    tiles: new Map([
      ...used.map((bottom): [string, FloorTile[]] => [
        `levels:${bottom}`,
        sortTiles(tilesByBottom.get(bottom) ?? []),
      ]),
      ...(roofs.length > 0
        ? [
            [ROOF_LEVEL_ID, sortTiles([...roofs, ...lowRoofs])] satisfies [
              string,
              FloorTile[],
            ],
          ]
        : []),
    ]),
  };
}

/**
 * Отличает крону от крыши: над фишкой крыша исчезает, а крона просвечивает.
 *
 * @param source - тайл Foundry
 * @param tile - его картинка
 * @returns true для кроны
 */
function isCrown(source: unknown, tile: FloorTile): boolean {
  return (
    !ROOF_NAME.test(tile.reference)
    && (CROWN_NAME.test(tile.reference)
      || (pickNumber(source, 'occlusion.alpha') ?? 0) > 0)
  );
}

/**
 * Читает тайл.
 *
 * @param source - тайл Foundry
 * @returns картинка или undefined, если тайл скрыт или пуст
 */
function readTile(source: unknown): FloorTile | undefined {
  const reference = pickString(source, 'texture.src', 'img');
  const width = pickNumber(source, 'width') ?? 0;
  const height = pickNumber(source, 'height') ?? 0;

  if (!reference || pick(source, 'hidden') === true || !width || !height) {
    return undefined;
  }

  return {
    reference,
    x: pickNumber(source, 'x') ?? 0,
    y: pickNumber(source, 'y') ?? 0,
    // До версии 12 отражение писали отрицательным размером
    width: Math.abs(width),
    height: Math.abs(height),
    rotation: pickNumber(source, 'rotation') ?? 0,
    isMirroredX: width < 0 !== (pickNumber(source, 'texture.scaleX') ?? 1) < 0,
    isMirroredY: height < 0 !== (pickNumber(source, 'texture.scaleY') ?? 1) < 0,
    alpha: Math.min(1, Math.max(0, pickNumber(source, 'alpha') ?? 1)),
  };
}

/**
 * Находит этажи, через которые проходит стена.
 *
 * @param wall - стена Foundry
 * @param levels - уровни снизу вверх
 * @returns этажи и высота
 */
export function placeModuleWall(
  wall: unknown,
  levels: readonly SceneLevel[],
): WallPlacement {
  // Нет границы — стена тянется в эту сторону без конца
  const bottom =
    pickNumber(
      wall,
      'flags.wall-height.bottom',
      'flags.wallHeight.wallHeightBottom',
    ) ?? Number.NEGATIVE_INFINITY;

  const top =
    pickNumber(
      wall,
      'flags.wall-height.top',
      'flags.wallHeight.wallHeightTop',
    ) ?? Number.POSITIVE_INFINITY;

  // На крыше стен нет: бесконечная стена кончается под ней
  const floors = levels.filter((level) => !level.isRoof);

  const crossed = floors.filter((level, index) => {
    const end = floors[index + 1]?.sourceBottom ?? Number.POSITIVE_INFINITY;

    return bottom < end && top > level.sourceBottom;
  });

  const [home, ...others] = crossed;

  if (!home) {
    return { levelIds: levels.slice(0, 1).map((level) => level.id) };
  }

  if (others.length > 0) {
    return { levelIds: crossed.map((level) => level.id) };
  }

  const offset = Math.max(0, bottom - home.sourceBottom);
  const floorHeight = home.wallHeight ?? Number.POSITIVE_INFINITY;
  // Верх записан включительно: 9 при этаже в 10 — стена до потолка
  const isLow = top - home.sourceBottom + 1 < floorHeight;

  return {
    levelIds: [home.id],
    ...(isLow ? { height: top - home.sourceBottom } : {}),
    ...(offset > 0 && offset < floorHeight ? { bottomOffset: offset } : {}),
  };
}

/**
 * Собирает лестницы и лифты.
 *
 * Проёмы Levels не нужны: где у картинки этажа прозрачно, там в VTTG нет пола
 * и виден этаж ниже.
 *
 * @param data - документ сцены
 * @param levels - уровни снизу вверх
 * @returns переходы
 */
export function readPassages(
  data: JsonRecord,
  levels: readonly SceneLevel[],
): FloorPassage[] {
  return pickList(data, 'drawings').flatMap((drawing): FloorPassage[] => {
    const mode = pickNumber(drawing, 'flags.levels.drawingMode') ?? 0;
    const points = readOutline(drawing);

    if (points.length < 3) {
      return [];
    }

    if (mode === ELEVATOR_MODE) {
      const heights = pickString(drawing, 'flags.levels.elevatorFloors')
        .split('|')
        .map((stop) => Number.parseFloat(stop.split(',')[0] ?? ''));

      const levelIds = levels
        .filter((level) => heights.includes(level.sourceBottom))
        .map((level) => level.id);

      return levelIds.length > 1 ? [{ kind: 'elevator', levelIds, points }] : [];
    }

    if (!STAIR_MODES.has(mode)) {
      return [];
    }

    const bottom = readElevation(drawing);
    const from = levels.filter((level) => level.sourceBottom <= bottom).at(-1);
    const top = pickNumber(drawing, 'flags.levels.rangeTop');

    const to = levels.find(
      (level) =>
        from !== undefined
        && level.sourceBottom > from.sourceBottom
        && level.sourceBottom >= (top ?? bottom),
    );

    return from && to
      ? [{ kind: 'climb', levelIds: [from.id, to.id], points }]
      : [];
  });
}

/**
 * Читает контур рисунка с учётом поворота.
 *
 * @param drawing - рисунок Foundry
 * @returns вершины в координатах сцены Foundry
 */
function readOutline(drawing: unknown): ScenePoint[] {
  const x = pickNumber(drawing, 'x') ?? 0;
  const y = pickNumber(drawing, 'y') ?? 0;
  const width = pickNumber(drawing, 'shape.width', 'width') ?? 0;
  const height = pickNumber(drawing, 'shape.height', 'height') ?? 0;

  // До версии 10 точки лежали парами, теперь — плоским списком
  const flat = [
    ...pickList(drawing, 'shape.points'),
    ...pickList(drawing, 'points'),
  ]
    .flat()
    .map(Number);

  const kind = pickString(drawing, 'shape.type', 'type');
  let local: ScenePoint[];

  if (flat.length >= 6 && flat.every(Number.isFinite)) {
    local = flat.flatMap((value, index) =>
      index % 2 === 0 ? [{ x: value, y: flat[index + 1] ?? 0 }] : [],
    );
  } else if (width <= 0 || height <= 0) {
    return [];
  } else if (kind === 'e') {
    local = Array.from({ length: ELLIPSE_POINTS }, (_entry, index) => {
      const angle = (index / ELLIPSE_POINTS) * 2 * Math.PI;

      return {
        x: (width / 2) * (1 + Math.cos(angle)),
        y: (height / 2) * (1 + Math.sin(angle)),
      };
    });
  } else {
    local = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ];
  }

  const first = local[0];
  const last = local.at(-1);

  // Замкнутый контур Foundry повторяет первую точку в конце
  if (local.length > 3 && first?.x === last?.x && first?.y === last?.y) {
    local = local.slice(0, -1);
  }

  const angle = ((pickNumber(drawing, 'rotation') ?? 0) * Math.PI) / 180;

  return local.map((point) => {
    const offsetX = point.x - width / 2;
    const offsetY = point.y - height / 2;

    return {
      x: x + width / 2 + offsetX * Math.cos(angle) - offsetY * Math.sin(angle),
      y: y + height / 2 + offsetX * Math.sin(angle) + offsetY * Math.cos(angle),
    };
  });
}
