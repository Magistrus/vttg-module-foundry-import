/**
 * Часть API модулей VTTG версии 2, которой пользуется модуль.
 *
 * Хост не публикует пакет типов для авторов модулей. Источник правды —
 * документация VTTG («Модули → Полный API модуля»); при расхождении верить ей.
 *
 * @module types/vttg
 */

import type { Component } from 'vue';

/** Ограничение, которое накладывает стена */
export type WallRestriction =
  | 'none'
  | 'normal'
  | 'limited'
  | 'proximity'
  | 'reverseProximity';

/** Единица расстояния сцены */
export type DistanceUnit = 'ft' | 'm' | 'mi' | 'km';

/** Настройки сетки */
export interface VttgGridSettings {
  /** `custom` — свой размер клетки; `fixed` его игнорирует */
  type: 'fixed' | 'custom';
  /** Форма клетки */
  shape: 'square' | 'hexPointy' | 'hexFlat' | 'none';
  /** Размер клетки в пикселях */
  cellSize: number;
  /** Видны ли линии */
  visible: boolean;
  /** Смещение по X */
  offsetX: number;
  /** Смещение по Y */
  offsetY: number;
  /** Единиц расстояния в клетке */
  scale: number;
  /** Единица расстояния */
  units: DistanceUnit;
}

/** Настройки освещения */
export interface VttgLightingSettings {
  /** 0 — день, 1 — полная тьма */
  darknessLevel: number;
  /** Запрет менять тьму из интерфейса */
  darknessLevelLock: boolean;
  /** Общий свет */
  globalIllumination: { enabled: boolean; threshold: number };
  /** Видны ли мастеру значки источников */
  lightControlsVisible: boolean;
}

/** Стена, дверь или окно */
export interface VttgWallInput {
  /** Вид линии */
  type: 'wall' | 'door' | 'window' | 'secret-door' | 'landscape';
  /** Один отрезок `[x1, y1, x2, y2]` */
  points: number[];
  /** Цвет в редакторе */
  color: string;
  /** Толщина линии */
  width: number;
  /** Видна только мастеру */
  adminOnly: boolean;
  /** Состояние двери */
  doorState?: 'open' | 'closed';
  /** Заперта ли */
  isLocked?: boolean;
  /** Движение */
  movement: WallRestriction;
  /** Зрение */
  vision: WallRestriction;
  /** Свет */
  light: WallRestriction;
  /** Звук */
  sound: WallRestriction;
  /** Дистанция зрения для «вблизи» и «издалека», единицы сцены */
  visionProximityThreshold?: number;
  /** Дистанция света для «вблизи» и «издалека», единицы сцены */
  lightProximityThreshold?: number;
  /** Плавное затухание */
  attenuation?: boolean;
  /** Прежняя форма запретов: её ещё читает часть приложения */
  blocksMovement: boolean;
  /** Блокирует ли зрение */
  blocksVision: boolean;
  /** Блокирует ли свет */
  blocksLight: boolean;
  /** Этаж; нет — тот, который смотрит мастер */
  floorId?: string;
  /** Стена сквозь несколько этажей */
  floorSpan?: { fromFloorId: string; toFloorId: string };
  /** Верх стены от пола этажа; нет — до потолка */
  height?: number;
  /** Зазор под стеной */
  bottomOffset?: number;
}

/** Источник света */
export interface VttgLightInput {
  /** X центра */
  x: number;
  /** Y центра */
  y: number;
  /** Радиус яркого света, пиксели */
  brightRadius: number;
  /** Радиус тусклого света, пиксели */
  dimRadius: number;
  /** Сила 0–1 */
  intensity: number;
  /** Цвет `#RRGGBB` */
  color: string;
  /** Угол конуса, 360 — круг */
  angle: number;
  /** Направление конуса, 0 — вправо */
  rotation: number;
  /** Включён ли */
  enabled: boolean;
  /** При какой тьме светит */
  darknessActivation: { min: number; max: number };
  /** Этаж; нет — тот, который смотрит мастер */
  floorId?: string;
}

/** Новая сцена */
export interface VttgSceneInput {
  /** Название */
  name: string;
  /** Ширина */
  width: number;
  /** Высота */
  height: number;
  /** Фон: путь от папки мира */
  backgroundImage?: string;
  /** Сетка; пропущенное дополнит хост */
  gridSettings: Partial<VttgGridSettings>;
  /** Кому видна */
  visibility: 'hidden' | 'visible' | 'navigable';
  /** Зрение и туман */
  visionSettings: { playerVisionEnabled: boolean; fogOfWarEnabled: boolean };
  /** Освещение */
  lightingSettings: VttgLightingSettings;
}

/** Страница новой записи журнала */
export interface VttgPageInput {
  /** Название */
  title: string;
  /** Markdown */
  content: string;
  /** Картинки под текстом */
  images: string[];
  /** Видна только мастеру */
  isHidden: boolean;
}

/** Ответ журнала */
export type VttgOutcome<IdField extends string> =
  | ({ ok: true } & Record<IdField, string>)
  | { ok: false; reason: string };

/** Как поставить фишку; координаты — её центр */
export interface VttgTokenPlacement {
  /** X центра */
  x: number;
  /** Y центра */
  y: number;
  /** Скрыта от игроков */
  hidden?: boolean;
  /** Поворот, 0 — картинка как есть */
  rotation?: number;
  /** Отношение */
  disposition?: 'friendly' | 'neutral' | 'hostile';
  /** Этаж; нет — тот, который смотрит мастер */
  floorId?: string;
}

/** Этаж сцены; отметки — в единицах сцены */
export interface VttgFloorInput {
  /** Название */
  name: string;
  /** Отметка пола; у базового этажа всегда 0 */
  bottom?: number;
  /** Высота стен; нет — по умолчанию хоста */
  wallHeight?: number;
  /** Фон: путь от папки мира */
  backgroundImage?: string;
}

/** Точка сцены */
export interface VttgPoint {
  /** X */
  x: number;
  /** Y */
  y: number;
}

/** Постройка этажа: контур пола, подъём, лифт */
export type VttgStructureInput = {
  /** Этаж */
  floorId: string;
  /** Контур */
  points: VttgPoint[];
} & (
  | { kind: 'floor-contour' }
  /** `hidesLowerFloor` — в лазе остаётся рисунок лестницы */
  | { kind: 'climb'; toFloorId: string; hidesLowerFloor: boolean }
  | { kind: 'elevator'; stops: string[] }
);

/** API, выданный модулю */
export interface VttgModuleApi {
  /** Сцены */
  scene: {
    /** Мастер ли пользователь */
    isGM: () => boolean;
    /** Создаёт сцену */
    createScene: (input: VttgSceneInput) => Promise<{ id: string }>;
    /** Добавляет стены */
    addWalls: (sceneId: string, walls: readonly VttgWallInput[]) => string[];
    /** Добавляет свет */
    addLights: (sceneId: string, lights: readonly VttgLightInput[]) => string[];
    /** Открывает сцену у текущего пользователя */
    openScene: (sceneId: string) => boolean;
    /** Открытая сцена */
    getCurrentScene: () => { readonly id: string } | null;
    /** Постройка этажей */
    structures: {
      /** Создаёт до 128 элементов одним действием */
      batch: (
        sceneId: string,
        batch: { create: VttgStructureInput[] },
      ) => Promise<string[]>;
    };
    /** Этажи; базовый (`base`) есть у каждой сцены */
    floors: {
      /** Этажи, известные клиенту */
      getFloors: (sceneId?: string) => ReadonlyArray<{ readonly id: string }>;
      /** Создаёт этаж и возвращает его id */
      create: (sceneId: string, input: VttgFloorInput) => Promise<string>;
      /** Правит этаж */
      update: (
        sceneId: string,
        floorId: string,
        patch: Partial<VttgFloorInput> & {
          /** `auto` — снизу видна крышей, над стоящими под ней прячется */
          roofDisplay?: 'auto' | 'shown' | 'hidden';
        },
      ) => Promise<void>;
    };
  };
  /** Существа мира */
  creatures: {
    /** Создаёт существо и ждёт подтверждения сервера */
    create: (input: Record<string, unknown>) => Promise<{ id: string }>;
  };
  /** Фишки открытой сцены */
  tokens: {
    /** Ставит фишку самого существа — одну на сцену */
    place: (
      sceneId: string,
      input: VttgTokenPlacement & { actorId: string },
    ) => string;
    /** Ставит копию существа со своими хитами */
    placeCopy: (
      sceneId: string,
      input: VttgTokenPlacement & {
        creatureId: string;
        resourceOverride?: number;
      },
    ) => Promise<{ tokenId: string; creatureId: string }>;
  };
  /** Игровая система мира */
  system: {
    /** Ключ активной системы */
    getActiveSystemId: () => string | null;
  };
  /** Журнал */
  journal: {
    /** Создаёт папку */
    createFolder: (input: {
      name: string;
      isHidden?: boolean;
    }) => Promise<VttgOutcome<'folderId'>>;
    /** Создаёт запись */
    createNote: (draft: {
      title: string;
      pages: VttgPageInput[];
      folderId?: string;
      isHidden: boolean;
    }) => Promise<VttgOutcome<'noteId'>>;
    /** Запись журнала; null — её нет или она ещё не дошла */
    getNote: (noteId: string) => {
      readonly pages: ReadonlyArray<{ readonly id: string }>;
    } | null;
    /** Маркеры на сцене */
    pins: {
      /** Ставит маркер; координаты — левый верхний угол клетки */
      place: (input: {
        noteId: string;
        /** Страница; нет — первая */
        pageId?: string;
        sceneId: string;
        x: number;
        y: number;
        floorId?: string;
        snap?: boolean;
      }) => Promise<VttgOutcome<'pinId'>>;
    };
  };
  /** Файлы мира */
  assets: {
    /** Загружает файл */
    upload: (
      folderPath: string,
      fileName: string,
      data: Blob,
    ) => Promise<{ relativePath: string; warning?: string }>;
    /** Адрес файла для браузера */
    resolveUrl: (relativePath: string) => string | null;
  };
  /** Окна */
  modals: {
    /** Открывает окно */
    open: (options: {
      component: Component;
      title?: string;
      props?: Record<string, unknown>;
    }) => string;
    /** Закрывает окно */
    close: (modalId: string) => void;
  };
  /** Уведомления */
  notifications: {
    /** Ошибка */
    error: (title: string, description?: string) => void;
    /** Успех */
    success: (title: string, description?: string) => void;
  };
  /** Места в интерфейсе */
  extensions: {
    /** Ставит компонент */
    register: (registration: {
      slotName: string;
      component: Component;
      order?: number;
      label?: string;
    }) => void;
  };
}

declare global {
  /** Точка регистрации модулей */
  // eslint-disable-next-line vars-on-top, no-var
  var VTTModules: {
    /** Регистрирует модуль */
    register: (moduleId: string, init: (api: VttgModuleApi) => void) => void;
  };
}
