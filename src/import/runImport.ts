/**
 * Перенос выбранных паков: сцены, журналы и таблицы — в мир, записи D&D 5e —
 * в архив модуля.
 *
 * Сбой одного документа не останавливает остальные: он попадает в отчёт.
 *
 * @module import/runImport
 */

import type { ConvertedNote } from '@/convert/journal';
import type { FoundryDocument } from '@/foundry/packs';
import type { BuiltPack } from '@/output/buildPack';
import type { SceneLevel } from '@/convert/floors';
import type { FloorPassage, FloorTile } from '@/convert/levelsModule';
import type { SceneWall } from '@/convert/scene';
import type {
  VttgModuleApi,
  VttgPageInput,
  VttgPoint,
  VttgStructureInput,
  VttgWallInput,
} from '@/types/vttg';
import type { Destination, LoadedModule } from './loadModule';
import type { FloorPainter, ImageSize, PaintedFloor, PaintLayer } from './floorPainter';
import type { ModuleImages, WebImageLoader } from './moduleImages';
import type { SceneCrowd } from './placeTokens';

import {
  convertJournal,
  convertRollTable,
  listJournalImages,
} from '@/convert/journal';
import { convertScene, readScene } from '@/convert/scene';
import {
  isImagePath,
  isVideoPath,
  isWebReference,
  resolveModuleFile,
} from '@/foundry/assetPath';
import { listHtmlImages } from '@/foundry/text';
import {
  buildModuleId,
  buildPack,
  buildSourceKey,
  claimAssetPath,
  MAX_ARCHIVE_BYTES,
} from '@/output/buildPack';
import { collectEntries, documentName } from '@/output/collectEntries';
import { pickString } from '@/util/json';
import { browserPainter } from './floorPainter';
import { chooseDestination } from './loadModule';
import { createModuleImages } from './moduleImages';
import { placeTokens } from './placeTokens';

/** Попыток поставить маркер, если точка уже занята другим */
const PIN_ATTEMPTS = 5;

/** Сдвиг маркера при занятой точке, пиксели */
const PIN_SHIFT = 12;

/** Сколько потерянных файлов называть в отчёте */
const LISTED_FILES = 3;

/** До какой длины показывать ссылку: бывают картинки прямо в адресе (`data:`) */
const LISTED_FILE_LENGTH = 120;

/** Сколько ждать появления этажей у клиента, мс */
const FLOORS_TIMEOUT = 10_000;

/** Как часто проверять, дошла ли рассылка сервера, мс */
const SYNC_INTERVAL = 30;

/** Сколько ждать появления записи у клиента, мс */
const NOTE_TIMEOUT = 5_000;

/** Созданная запись журнала */
interface CreatedNote {
  /** Id записи VTTG */
  noteId: string;
  /** Id страниц Foundry в порядке страниц записи */
  pageSourceIds: string[];
}

/** Наибольшая сторона картинки, которую сервер не ужимает */
const MAX_SCENE_SIDE = 8192;

/** Элементов постройки в одном пакете */
const STRUCTURE_BATCH_SIZE = 128;

/** Базовый этаж есть у каждой сцены VTTG */
const BASE_FLOOR_ID = 'base';

/** Подписи видов, которые модуль не переносит */
const UNSUPPORTED_KINDS: Readonly<Record<string, string>> = {
  Macro: 'макросы',
  Playlist: 'плейлисты',
  Cards: 'колоды карт',
  Actor: 'существа других игровых систем',
  Item: 'предметы других игровых систем',
};

/** Что выбрал мастер */
export interface ImportSettings {
  /** Номера паков в списке */
  packIndexes: ReadonlySet<number>;
  /** Переносить сцены */
  scenes: boolean;
  /** Расставлять фишки перенесённых сцен */
  tokens: boolean;
  /** Переносить журналы и таблицы */
  journals: boolean;
  /** Качать картинки журналов, которых в модуле нет, по ссылкам */
  webImages: boolean;
  /** Собирать компендиум */
  compendium: boolean;
}

/** Итог */
export interface ImportReport {
  /** Создано сцен */
  sceneCount: number;
  /** Создано стен */
  wallCount: number;
  /** Создано этажей кроме базового */
  floorCount: number;
  /** Создано лестниц и лифтов */
  passageCount: number;
  /** Создано источников света */
  lightCount: number;
  /** Поставлено маркеров */
  pinCount: number;
  /** Расставлено фишек */
  tokenCount: number;
  /** Создано существ в мире для фишек */
  creatureCount: number;
  /** Создано записей журнала */
  noteCount: number;
  /** Загружено файлов */
  fileCount: number;
  /** Архив компендиума */
  pack?: BuiltPack;
  /** Что перенеслось не полностью */
  warnings: string[];
  /** Что не переносится: подпись → количество */
  unsupported: Map<string, number>;
}

/** Сообщает о ходе: подпись и доля 0–1 */
export type ProgressCallback = (label: string, progress: number) => void;

/** Измеряет загруженную картинку */
export type ImageMeasurer = (
  url: string,
) => Promise<{ width: number; height: number }>;

/**
 * Измеряет картинку в браузере.
 *
 * Мерить надо загруженную: сервер ужимает стороны больше 8192 px.
 *
 * @param url - адрес
 * @returns размеры
 */
function measureImage(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();

    image.onload = () =>
      resolve({ width: image.naturalWidth, height: image.naturalHeight });

    image.onerror = () => reject(new Error('загруженный фон не читается'));
    image.src = url;
  });
}

/**
 * Достаёт текст ошибки.
 *
 * @param error - пойманное значение
 * @returns текст
 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Переносит модуль.
 *
 * @param api - API модуля
 * @param loaded - прочитанный модуль Foundry
 * @param settings - выбор мастера
 * @param onProgress - ход
 * @param measure - измеритель картинок
 * @param loadWebImage - чем скачивать картинки по ссылкам
 * @param painter - чем складывать картинки этажей
 * @returns отчёт
 * @throws Error если пользователь не мастер
 */
export async function runImport(
  api: VttgModuleApi,
  loaded: LoadedModule,
  settings: ImportSettings,
  onProgress: ProgressCallback,
  measure: ImageMeasurer = measureImage,
  loadWebImage?: WebImageLoader,
  painter: FloorPainter = browserPainter,
): Promise<ImportReport> {
  if (!api.scene.isGM()) {
    throw new Error('Перенос доступен только мастеру');
  }

  const byDestination: Record<Destination, FoundryDocument[]> = {
    scenes: [],
    journals: [],
    tables: [],
    compendium: [],
    unsupported: [],
  };

  for (const [index, { pack, documents }] of loaded.packs.entries()) {
    if (settings.packIndexes.has(index)) {
      for (const document of documents) {
        byDestination[chooseDestination(document, pack.system)].push(document);
      }
    }
  }

  const report: ImportReport = {
    sceneCount: 0,
    wallCount: 0,
    floorCount: 0,
    passageCount: 0,
    lightCount: 0,
    pinCount: 0,
    tokenCount: 0,
    creatureCount: 0,
    noteCount: 0,
    fileCount: 0,
    warnings: [],
    unsupported: new Map(),
  };

  for (const document of byDestination.unsupported) {
    const label = UNSUPPORTED_KINDS[document.kind] ?? document.kind;

    report.unsupported.set(label, (report.unsupported.get(label) ?? 0) + 1);
  }

  const images = createModuleImages(api, loaded, loadWebImage);

  if (settings.journals && settings.webImages) {
    await images.downloadWeb(
      loaded.packs.flatMap((entry, index) =>
        settings.packIndexes.has(index) ? entry.webImages : [],
      ),
      (done, total) =>
        onProgress(`Картинки из интернета: ${done} из ${total}`, done / total),
    );
  }

  // Журналы раньше сцен: маркерам нужны id созданных записей
  const noteIds = settings.journals
    ? await importJournals(
        api,
        loaded,
        byDestination.journals,
        byDestination.tables,
        images,
        report,
        onProgress,
      )
    : new Map<string, CreatedNote>();

  const crowds: SceneCrowd[] = [];

  if (settings.scenes) {
    for (const [index, document] of byDestination.scenes.entries()) {
      const name = documentName(document.data);

      onProgress(`Сцена «${name}»`, index / byDestination.scenes.length);

      try {
        crowds.push(
          await importScene(
            api,
            document,
            images,
            noteIds,
            report,
            measure,
            painter,
          ),
        );
      } catch (error) {
        report.warnings.push(`Сцена «${name}»: ${describeError(error)}`);
      }
    }
  }

  // Фишки ставятся только на открытую сцену, поэтому — после всех сцен
  if (settings.tokens) {
    await placeTokens(api, loaded, crowds, images, report, onProgress);
  }

  if (settings.compendium && byDestination.compendium.length > 0) {
    onProgress('Компендиум', 0);
    await assembleCompendium(loaded, byDestination.compendium, report);
  }

  report.fileCount = images.countUploaded();

  const failures = [...images.failures];
  const webFailures = [...images.webFailures];

  const webImageCount = failures.filter(
    (reference) =>
      isWebReference(reference) && !images.webFailures.has(reference.trim()),
  ).length;

  const lostFiles = failures.filter((reference) => !isWebReference(reference));

  if (webFailures.length > 0) {
    const examples = webFailures
      .slice(0, LISTED_FILES)
      .map(
        ([reference, reason]) =>
          `${reference.slice(0, LISTED_FILE_LENGTH)} — ${reason}`,
      );

    report.warnings.push(
      `Не скачалось картинок: ${webFailures.length}. Например: ${examples.join('; ')}`,
    );
  }

  if (webImageCount > 0) {
    report.warnings.push(
      `Картинок из интернета: ${webImageCount} — в модуле только ссылки на них, они не скачивались. На страницах-картинках журнала осталась ссылка`,
    );
  }

  if (lostFiles.length > 0) {
    report.warnings.push(
      `Файлов не перенесено: ${lostFiles.length} — их нет в модуле или VTTG не принимает такой формат. Например: ${lostFiles
        .slice(0, LISTED_FILES)
        .map((reference) => reference.slice(0, LISTED_FILE_LENGTH))
        .join('; ')}`,
    );
  }

  onProgress('Готово', 1);

  return report;
}

/**
 * Создаёт записи журнала.
 *
 * @param api - API модуля
 * @param loaded - модуль Foundry
 * @param journals - журналы
 * @param tables - таблицы бросков
 * @param images - загрузчик картинок
 * @param report - отчёт; пополняется
 * @param onProgress - ход
 * @returns id журнала Foundry → созданная запись
 */
async function importJournals(
  api: VttgModuleApi,
  loaded: LoadedModule,
  journals: readonly FoundryDocument[],
  tables: readonly FoundryDocument[],
  images: ModuleImages,
  report: ImportReport,
  onProgress: ProgressCallback,
): Promise<Map<string, CreatedNote>> {
  const noteIds = new Map<string, CreatedNote>();

  if (journals.length + tables.length === 0) {
    return noteIds;
  }

  const folder = await api.journal.createFolder({
    name: loaded.manifest.title,
    isHidden: true,
  });

  if (!folder.ok) {
    report.warnings.push(
      `Папка журнала не создана (${folder.reason}) — записи лежат в корне`,
    );
  }

  /**
   * Создаёт запись и отмечает её в отчёте.
   *
   * @param note - запись
   */
  async function createNote(note: ConvertedNote): Promise<void> {
    const outcome = await api.journal.createNote({
      title: note.title,
      pages: note.pages,
      ...(folder.ok ? { folderId: folder.folderId } : {}),
      isHidden: true,
    });

    if (!outcome.ok) {
      throw new Error(outcome.reason);
    }

    report.noteCount++;
    noteIds.set(note.sourceId, {
      noteId: outcome.noteId,
      pageSourceIds: note.pageSourceIds,
    });
  }

  /**
   * Загружает картинки, которые VTTG покажет.
   *
   * @param references - ссылки Foundry
   */
  async function uploadImages(references: readonly string[]): Promise<void> {
    for (const reference of new Set(references)) {
      await images.upload(reference);
    }
  }

  for (const [index, { data }] of journals.entries()) {
    const name = documentName(data);

    onProgress(`Журнал «${name}»`, index / journals.length);

    try {
      await uploadImages(listJournalImages(data));

      const note = convertJournal(data, images.addressOf);

      report.warnings.push(
        ...note.warnings.map((warning) => `Журнал «${name}»: ${warning}`),
      );

      // Пустые журналы-разделители в Foundry обычны: создавать нечего
      if (note.pages.length > 0) {
        await createNote(note);
      }
    } catch (error) {
      report.warnings.push(`Журнал «${name}»: ${describeError(error)}`);
    }
  }

  const pages: VttgPageInput[] = [];

  for (const { data } of tables) {
    await uploadImages(listHtmlImages(pickString(data, 'description')));
    pages.push(convertRollTable(data, images.addressOf));
  }

  if (pages.length > 0) {
    try {
      await createNote({
        sourceId: '',
        title: 'Таблицы бросков',
        pages,
        pageSourceIds: [],
        warnings: [],
      });
    } catch (error) {
      report.warnings.push(`Таблицы бросков: ${describeError(error)}`);
    }
  }

  return noteIds;
}

/**
 * Создаёт сцену со стенами, светом и маркерами.
 *
 * @param api - API модуля
 * @param document - сцена Foundry
 * @param images - загрузчик
 * @param noteIds - записи журнала для маркеров
 * @param report - отчёт; пополняется
 * @param measure - измеритель картинок
 * @param painter - чем складывать картинки этажей
 * @returns созданная сцена и её фишки
 */
async function importScene(
  api: VttgModuleApi,
  document: FoundryDocument,
  images: ModuleImages,
  noteIds: ReadonlyMap<string, CreatedNote>,
  report: ImportReport,
  measure: ImageMeasurer,
  painter: FloorPainter,
): Promise<SceneCrowd> {
  const source = readScene(document.data);
  let size = { width: source.width, height: source.height };
  let backgroundImage: string | undefined;

  const baseLevelId = source.levels.find((level) => level.isBase)?.id ?? '';

  // Фон придётся рисовать самим, если поверх него лежат тайлы первого этажа
  const isPainted =
    (source.floorTiles?.get(baseLevelId)?.length ?? 0) > 0
    && !isVideoPath(source.background);

  const backgroundData =
    isPainted && source.background
      ? await images.read(source.background)
      : undefined;

  if (isPainted) {
    size = limitSize(
      backgroundData ? await painter.measure(backgroundData) : size,
    );
  } else if (source.background) {
    backgroundImage = await images.upload(source.background);

    const url = backgroundImage
      ? api.assets.resolveUrl(backgroundImage)
      : null;

    if (!backgroundImage) {
      report.warnings.push(
        `Сцена «${source.name}»: фона нет в модуле, создана без картинки`,
      );
    } else if (url && !isVideoPath(source.background)) {
      size = await measure(url);
    }
  }

  const geometry = convertScene(source, size);
  const cellSize = geometry.grid.cellSize ?? 1;
  const contours = new Map<string, VttgPoint[][]>();
  const levels: SceneLevel[] = [];

  for (const level of source.levels) {
    const isBackgroundVideo = level.isBase && !isPainted;

    const layers = isBackgroundVideo
      ? []
      : await readLayers(geometry.floorTiles.get(level.id) ?? [], images);

    if (level.isBase && backgroundData) {
      layers.unshift({
        reference: source.background,
        data: backgroundData,
        x: 0,
        y: 0,
        ...size,
        rotation: 0,
        isMirroredX: false,
        isMirroredY: false,
        alpha: 1,
      });
    }

    const painted =
      layers.length > 0
        ? await painter.paint(size, layers, cellSize)
        : undefined;

    const image = painted
      ? await images.storeCreated(
          `floors/${source.name}-${level.name}.webp`,
          painted.data,
        )
      : undefined;

    if (level.isBase) {
      backgroundImage = image ?? backgroundImage;
    } else if (painted) {
      contours.set(level.id, painted.contours);
    }

    // Крыша без картинки легла бы сплошным полом на всю сцену
    if (image || !level.isRoof) {
      levels.push(image ? { ...level, createdImage: image } : level);
    }
  }

  report.warnings.push(
    ...geometry.warnings.map(
      (warning) => `Сцена «${source.name}»: ${warning}`,
    ),
  );

  const scene = await api.scene.createScene({
    name: source.name,
    ...size,
    ...(backgroundImage ? { backgroundImage } : {}),
    gridSettings: geometry.grid,
    visibility: 'hidden',
    visionSettings: {
      playerVisionEnabled: geometry.needsVision,
      fogOfWarEnabled: true,
    },
    lightingSettings: {
      darknessLevel: geometry.darkness,
      darknessLevelLock: false,
      globalIllumination: { enabled: geometry.hasGlobalLight, threshold: 1 },
      lightControlsVisible: true,
    },
  });

  report.sceneCount++;

  const floorIds = await createFloors(
    api,
    scene.id,
    source.name,
    levels,
    images,
    report,
  );

  await createStructures(
    api,
    scene.id,
    source.name,
    floorIds,
    contours,
    geometry.passages,
    report,
  );

  // Все стены одним вызовом: так импорт отменяется одним Ctrl+Z
  const walls = geometry.walls.flatMap((wall) => assignFloors(wall, floorIds));

  if (walls.length > 0) {
    api.scene.addWalls(scene.id, walls);
    report.wallCount += walls.length;
  }

  const lights = geometry.lights.map(({ light, levelId }) => {
    const floorId = floorIds.get(levelId);

    return floorId ? { ...light, floorId } : light;
  });

  if (lights.length > 0) {
    api.scene.addLights(scene.id, lights);
    report.lightCount += lights.length;
  }

  const halfCell = (geometry.grid.cellSize ?? 0) / 2;
  let missingPins = 0;

  for (const pin of geometry.pins) {
    const note = noteIds.get(pin.entryId);
    const noteId = note?.noteId;
    const pageId = note ? await findPageId(api, note, pin.pageId) : undefined;
    const floorId = floorIds.get(pin.levelId);
    let isPlaced = false;

    // Две метки в одной точке стоять не могут — вторая сдвигается
    for (
      let attempt = 0;
      noteId && !isPlaced && attempt < PIN_ATTEMPTS;
      attempt++
    ) {
      const outcome = await api.journal.pins.place({
        noteId,
        ...(pageId ? { pageId } : {}),
        sceneId: scene.id,
        x: pin.x - halfCell + attempt * PIN_SHIFT,
        y: pin.y - halfCell,
        ...(floorId ? { floorId } : {}),
        snap: false,
      });

      isPlaced = outcome.ok;

      if (!outcome.ok && outcome.reason !== 'occupied') {
        break;
      }
    }

    if (isPlaced) {
      report.pinCount++;
    } else {
      missingPins++;
    }
  }

  if (missingPins > 0) {
    report.warnings.push(
      `Сцена «${source.name}»: маркеров не поставлено — ${missingPins} (их журналы не переносились или пусты)`,
    );
  }

  return {
    sceneId: scene.id,
    name: source.name,
    tokens: geometry.tokens,
    floorIds,
  };
}

/**
 * Находит страницу созданной записи по странице Foundry.
 *
 * @param api - API модуля
 * @param note - созданная запись
 * @param sourcePageId - id страницы Foundry
 * @returns id страницы VTTG; undefined — метка вела на запись целиком или
 * страница не перенеслась
 */
async function findPageId(
  api: VttgModuleApi,
  note: CreatedNote,
  sourcePageId: string,
): Promise<string | undefined> {
  const position = sourcePageId ? note.pageSourceIds.indexOf(sourcePageId) : -1;

  if (position < 0) {
    return undefined;
  }

  const deadline = Date.now() + NOTE_TIMEOUT;
  let created = api.journal.getNote(note.noteId);

  // Рассылка о новой записи может прийти позже ответа сервера
  while (!created && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, SYNC_INTERVAL));
    created = api.journal.getNote(note.noteId);
  }

  return created?.pages[position]?.id;
}

/**
 * Создаёт этажи сцены по уровням Foundry.
 *
 * @param api - API модуля
 * @param sceneId - сцена VTTG
 * @param sceneName - её название для отчёта
 * @param levels - уровни снизу вверх
 * @param images - загрузчик
 * @param report - отчёт; пополняется
 * @returns уровень Foundry → этаж VTTG; пусто — сцена одноэтажная
 */
async function createFloors(
  api: VttgModuleApi,
  sceneId: string,
  sceneName: string,
  levels: readonly SceneLevel[],
  images: ModuleImages,
  report: ImportReport,
): Promise<Map<string, string>> {
  const floorIds = new Map<string, string>();

  for (const level of levels) {
    const fields = {
      name: level.name,
      ...(level.wallHeight ? { wallHeight: level.wallHeight } : {}),
    };

    try {
      if (level.isBase) {
        floorIds.set(level.id, BASE_FLOOR_ID);
        await api.scene.floors.update(sceneId, BASE_FLOOR_ID, fields);

        continue;
      }

      const backgroundImage =
        level.createdImage
        ?? (level.background
          ? await images.upload(level.background)
          : undefined);

      const floorId = await api.scene.floors.create(sceneId, {
        ...fields,
        bottom: level.bottom,
        ...(backgroundImage ? { backgroundImage } : {}),
      });

      floorIds.set(level.id, floorId);
      report.floorCount++;

      if (level.isRoof) {
        await api.scene.floors.update(sceneId, floorId, {
          roofDisplay: 'auto',
        });
      }
    } catch (error) {
      report.warnings.push(
        `Сцена «${sceneName}»: этаж «${level.name}» — ${describeError(error)}`,
      );
    }
  }

  await waitForFloors(api, sceneId, [...floorIds.values()]);

  return floorIds;
}

/**
 * Ужимает размер сцены до того, который сервер оставит как есть.
 *
 * @param size - размер
 * @returns размер не больше предела по каждой стороне
 */
function limitSize(size: ImageSize): ImageSize {
  const scale = Math.min(1, MAX_SCENE_SIDE / Math.max(size.width, size.height));

  return {
    width: Math.round(size.width * scale),
    height: Math.round(size.height * scale),
  };
}

/**
 * Читает файлы тайлов этажа; тайлы без файла пропускает.
 *
 * @param tiles - тайлы
 * @param images - загрузчик
 * @returns слои для рисования
 */
async function readLayers(
  tiles: readonly FloorTile[],
  images: ModuleImages,
): Promise<PaintLayer[]> {
  const layers: PaintLayer[] = [];

  for (const tile of tiles) {
    const data = await images.read(tile.reference);

    if (data) {
      layers.push({ ...tile, data });
    }
  }

  return layers;
}

/**
 * Создаёт контуры пола, лестницы и лифты.
 *
 * @param api - API модуля
 * @param sceneId - сцена VTTG
 * @param sceneName - её название для отчёта
 * @param floorIds - уровень Foundry → этаж VTTG
 * @param contours - уровень → контуры пола
 * @param passages - лестницы и лифты
 * @param report - отчёт; пополняется
 */
async function createStructures(
  api: VttgModuleApi,
  sceneId: string,
  sceneName: string,
  floorIds: ReadonlyMap<string, string>,
  contours: ReadonlyMap<string, PaintedFloor['contours']>,
  passages: readonly FloorPassage[],
  report: ImportReport,
): Promise<void> {
  const drafts: VttgStructureInput[] = [...contours].flatMap(
    ([levelId, polygons]) => {
      const floorId = floorIds.get(levelId);

      return floorId
        ? polygons.map(
            (points): VttgStructureInput => ({
              kind: 'floor-contour',
              floorId,
              points,
            }),
          )
        : [];
    },
  );

  const contourCount = drafts.length;

  for (const { kind, levelIds, points } of passages) {
    const stops = levelIds.flatMap((levelId) => floorIds.get(levelId) ?? []);
    const [floorId, toFloorId] = stops;

    if (floorId && toFloorId) {
      drafts.push(
        kind === 'climb'
          ? { kind, floorId, toFloorId, points, hidesLowerFloor: true }
          : { kind, floorId, stops, points },
      );
    }
  }

  try {
    for (let start = 0; start < drafts.length; start += STRUCTURE_BATCH_SIZE) {
      await api.scene.structures.batch(sceneId, {
        create: drafts.slice(start, start + STRUCTURE_BATCH_SIZE),
      });
    }

    report.passageCount += drafts.length - contourCount;
  } catch (error) {
    report.warnings.push(
      `Сцена «${sceneName}»: контуры пола и лестницы созданы не все — ${describeError(error)}`,
    );
  }
}

/**
 * Ждёт, пока клиент узнает о созданных этажах: рассылка сервера может прийти
 * позже его ответа, а стену на незнакомом этаже клиент отклоняет.
 *
 * @param api - API модуля
 * @param sceneId - сцена
 * @param floorIds - созданные этажи
 * @throws Error если этажи не появились вовремя
 */
async function waitForFloors(
  api: VttgModuleApi,
  sceneId: string,
  floorIds: readonly string[],
): Promise<void> {
  const deadline = Date.now() + FLOORS_TIMEOUT;

  while (floorIds.length > 0) {
    const known = new Set(
      api.scene.floors.getFloors(sceneId).map((floor) => floor.id),
    );

    if (floorIds.every((floorId) => known.has(floorId))) {
      return;
    }

    if (Date.now() > deadline) {
      throw new Error('этажи не появились вовремя, стены и свет не добавлены');
    }

    await new Promise((resolve) => setTimeout(resolve, SYNC_INTERVAL));
  }
}

/**
 * Раскладывает стену по этажам: через соседние этажи она идёт насквозь одной
 * стеной, через несоседние — отдельной копией на каждом.
 *
 * @param source - стена и её уровни
 * @param floorIds - уровень → этаж, в порядке снизу вверх
 * @returns стены; пусто — её этаж не создался
 */
function assignFloors(
  { wall, levelIds }: SceneWall,
  floorIds: ReadonlyMap<string, string>,
): VttgWallInput[] {
  if (levelIds.length === 0) {
    return [wall];
  }

  const order = [...floorIds.keys()];
  const present = levelIds.filter((levelId) => floorIds.has(levelId));

  const isContinuous = present.every(
    (levelId, position) =>
      order.indexOf(levelId) === order.indexOf(present[0] ?? '') + position,
  );

  const homes = present.flatMap((levelId) => floorIds.get(levelId) ?? []);
  const fromFloorId = homes[0];
  const toFloorId = homes.at(-1);

  return isContinuous && fromFloorId && toFloorId && homes.length > 1
    ? [{ ...wall, floorId: fromFloorId, floorSpan: { fromFloorId, toFloorId } }]
    : homes.map((floorId) => ({ ...wall, floorId }));
}

/**
 * Собирает архив компендиума.
 *
 * @param loaded - модуль Foundry
 * @param documents - документы D&D 5e
 * @param report - отчёт; пополняется
 */
async function assembleCompendium(
  loaded: LoadedModule,
  documents: readonly FoundryDocument[],
  report: ImportReport,
): Promise<void> {
  const paths = new Set(loaded.files.paths);
  const moduleId = buildModuleId(loaded.manifest.id);
  /** Файл модуля Foundry → путь в архиве */
  const usedAssets = new Map<string, string>();
  const takenPaths = new Set<string>();

  const collected = collectEntries(documents, {
    sourceKey: buildSourceKey(loaded.manifest.id),
    resolveImage: (reference) => {
      const path = resolveModuleFile(reference, loaded.manifest, paths);

      // Значки ядра Foundry (`icons/…`) — не часть модуля
      if (!path || !isImagePath(path)) {
        return undefined;
      }

      const assetPath =
        usedAssets.get(path) ?? claimAssetPath(path, takenPaths);

      usedAssets.set(path, assetPath);

      return `/module-assets/${moduleId}/${assetPath}`;
    },
  });

  for (const [label, count] of collected.unsupported) {
    report.unsupported.set(
      label,
      (report.unsupported.get(label) ?? 0) + count,
    );
  }

  report.warnings.push(...collected.failures);

  if (collected.incompleteDamage > 0) {
    report.warnings.push(
      `У записей компендиума (${collected.incompleteDamage}) часть формул урона не переводится — она осталась только в описании`,
    );
  }

  const assets = new Map<string, Uint8Array>();

  for (const [path, assetPath] of usedAssets) {
    const data = await loaded.files.read(path);

    if (data) {
      assets.set(assetPath, data);
    }
  }

  const pack = buildPack(loaded.manifest, collected, assets);

  if (pack) {
    report.pack = pack;

    if (pack.data.byteLength > MAX_ARCHIVE_BYTES) {
      report.warnings.push(
        'Архив компендиума больше 200 МБ — VTTG его не установит; перенесите паки по частям',
      );
    }
  }
}
