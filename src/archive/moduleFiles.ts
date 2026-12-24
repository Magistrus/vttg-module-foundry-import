/**
 * Файлы модуля Foundry: из zip-архива или из выбранной папки.
 *
 * Архив не распаковывается целиком: модуль с картами весит сотни мегабайт, а
 * нужны из него паки и только те картинки, на которые ссылаются документы.
 *
 * @module archive/moduleFiles
 */

import { unzipSync } from 'fflate';

/** Предел одного распакованного файла — защита от «zip-бомбы» */
const MAX_ENTRY_BYTES = 512 * 1024 * 1024;

/** Имена манифестов Foundry по убыванию приоритета */
const MANIFEST_NAMES = ['module.json', 'system.json', 'world.json'];

/** Файлы одного модуля; пути — от папки, где лежит манифест */
export interface ModuleFiles {
  /** Имя манифеста в корне (`module.json`) */
  manifestName: string;
  /** Все пути */
  paths: readonly string[];
  /** Читает файл; undefined — такого нет */
  read: (path: string) => Promise<Uint8Array | undefined>;
}

/** Источник до поиска корня модуля */
interface RawFiles {
  /** Пути как в архиве */
  paths: string[];
  /** Читает файл по пути как в архиве */
  read: (path: string) => Promise<Uint8Array | undefined>;
}

/**
 * Находит манифест модуля, ближайший к корню.
 *
 * @param paths - пути файлов
 * @returns путь манифеста или undefined
 */
function findManifest(paths: readonly string[]): string | undefined {
  const candidates = paths.filter((path) =>
    MANIFEST_NAMES.includes(path.split('/').at(-1) ?? ''),
  );

  return candidates.sort((left, right) => {
    const depth = left.split('/').length - right.split('/').length;

    return depth !== 0
      ? depth
      : MANIFEST_NAMES.indexOf(left.split('/').at(-1) ?? '')
        - MANIFEST_NAMES.indexOf(right.split('/').at(-1) ?? '');
  })[0];
}

/**
 * Отсчитывает пути от папки с манифестом.
 *
 * @param raw - файлы как есть
 * @returns файлы модуля
 * @throws Error если манифеста нет
 */
function rootAtManifest(raw: RawFiles): ModuleFiles {
  const manifestPath = findManifest(raw.paths);

  if (!manifestPath) {
    throw new Error(
      'Не найден module.json — выберите архив или папку модуля Foundry VTT',
    );
  }

  const prefix = manifestPath.slice(0, manifestPath.lastIndexOf('/') + 1);

  return {
    manifestName: manifestPath.slice(prefix.length),
    paths: raw.paths
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length)),
    read: (path) => raw.read(`${prefix}${path}`),
  };
}

/**
 * Открывает zip-архив модуля.
 *
 * @param data - содержимое архива
 * @returns файлы модуля
 * @throws Error если архив не читается или в нём нет манифеста
 */
export function openZip(data: Uint8Array): ModuleFiles {
  const sizes = new Map<string, number>();
  // Архивы, собранные старым PowerShell, несут обратные слэши.
  const originalNames = new Map<string, string>();

  try {
    unzipSync(data, {
      filter: (entry) => {
        const path = entry.name.replaceAll('\\', '/');

        if (!path.endsWith('/')) {
          sizes.set(path, entry.originalSize);
          originalNames.set(path, entry.name);
        }

        return false;
      },
    });
  } catch {
    throw new Error('Файл не похож на zip-архив или повреждён');
  }

  return rootAtManifest({
    paths: [...sizes.keys()],
    read: async (path) => {
      const originalName = originalNames.get(path);

      if (originalName === undefined) {
        return undefined;
      }

      if ((sizes.get(path) ?? 0) > MAX_ENTRY_BYTES) {
        throw new Error(`Файл слишком большой: ${path}`);
      }

      return unzipSync(data, {
        filter: (entry) => entry.name === originalName,
      })[originalName];
    },
  });
}

/**
 * Открывает папку модуля, выбранную в системном окне.
 *
 * @param files - файлы из `<input webkitdirectory>`
 * @returns файлы модуля
 * @throws Error если в папке нет манифеста
 */
export function openFolder(files: readonly File[]): ModuleFiles {
  const byPath = new Map(
    files.map((file) => [file.webkitRelativePath || file.name, file]),
  );

  return rootAtManifest({
    paths: [...byPath.keys()],
    read: async (path) => {
      const file = byPath.get(path);

      return file ? new Uint8Array(await file.arrayBuffer()) : undefined;
    },
  });
}
