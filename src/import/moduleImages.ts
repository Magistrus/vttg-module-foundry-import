/**
 * Загрузка картинок модуля Foundry в мир VTTG.
 *
 * @module import/moduleImages
 */

import type { VttgModuleApi } from '@/types/vttg';
import type { LoadedModule } from './loadModule';
import type { WebImage } from './webImages';

import {
  isImagePath,
  isWebReference,
  resolveModuleFile,
} from '@/foundry/assetPath';
import { claimAssetPath } from '@/output/buildPack';
import { slugify } from '@/util/slug';
import { ConnectionError, downloadImage, parseWebAddress } from './webImages';

/** Сколько картинок качать одновременно */
const PARALLEL_DOWNLOADS = 4;

/** После скольких сбоев связи подряд перестать пробовать */
const MAX_CONNECTION_FAILURES = 10;

/** Скачивает картинку по проверенному адресу */
export type WebImageLoader = (address: URL) => Promise<WebImage>;

/** Папка мира для файлов из Foundry */
const WORLD_FOLDER = 'foundry';

/** Типы содержимого по расширению */
const MIME_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  webm: 'video/webm',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
};

/** Загрузчик: каждый файл уходит в мир один раз */
export interface ModuleImages {
  /** Загружает файл по ссылке Foundry; undefined — файла нет в модуле */
  upload: (reference: string) => Promise<string | undefined>;
  /** Есть ли в модуле такая картинка */
  isAvailable: (reference: string) => boolean;
  /** Адрес уже загруженной картинки */
  addressOf: (reference: string) => string | undefined;
  /** Читает картинку модуля; undefined — такой нет */
  read: (reference: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
  /** Кладёт в мир картинку, собранную при переносе */
  storeCreated: (
    path: string,
    data: Uint8Array<ArrayBuffer>,
  ) => Promise<string>;
  /** Скачивает картинки по ссылкам и кладёт их в мир */
  downloadWeb: (
    references: readonly string[],
    onProgress: (done: number, total: number) => void,
  ) => Promise<void>;
  /** Нескачанные ссылки → причина */
  webFailures: Map<string, string>;
  /** Сколько файлов загружено */
  countUploaded: () => number;
  /** Ссылки, которые загрузить не удалось */
  failures: Set<string>;
}

/**
 * Кодирует путь мира для адреса.
 *
 * @param relativePath - путь от папки мира
 * @returns `/world/…`
 */
function toWorldAddress(relativePath: string): string {
  return `/world/${relativePath.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Раскодирует часть адреса.
 *
 * @param segment - часть пути
 * @returns обычный текст
 */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Создаёт загрузчик.
 *
 * @param api - API модуля
 * @param loaded - модуль Foundry
 * @param loadWebImage - чем скачивать картинки по ссылкам
 * @returns загрузчик
 */
export function createModuleImages(
  api: VttgModuleApi,
  loaded: LoadedModule,
  loadWebImage: WebImageLoader = downloadImage,
): ModuleImages {
  const paths = new Set(loaded.files.paths);
  const uploads = new Map<string, Promise<string>>();
  const relativePaths = new Map<string, string>();
  const takenPaths = new Set<string>();
  const failures = new Set<string>();
  const webFailures = new Map<string, string>();
  const root = `${WORLD_FOLDER}/${slugify(loaded.manifest.id) || 'module'}`;

  /**
   * Отправляет файл в мир.
   *
   * @param path - путь в модуле
   * @returns путь от папки мира
   */
  async function send(path: string): Promise<string> {
    const data = await loaded.files.read(path);

    if (!data) {
      throw new Error('файла нет в модуле');
    }

    return store(path, path, new Uint8Array(data));
  }

  /**
   * Кладёт содержимое в папку мира и запоминает адрес.
   *
   * @param key - путь в модуле или ссылка, по которым картинку потом ищут
   * @param path - желаемый путь
   * @param data - содержимое
   * @returns путь от папки мира
   */
  async function store(
    key: string,
    path: string,
    data: Uint8Array<ArrayBuffer>,
  ): Promise<string> {
    const target = `${root}/${claimAssetPath(path, takenPaths).slice('assets/'.length)}`;
    const extension = target.split('.').at(-1) ?? '';
    const separator = target.lastIndexOf('/');

    const uploaded = await api.assets.upload(
      target.slice(0, separator),
      target.slice(separator + 1),
      new Blob([data], {
        type: MIME_TYPES[extension] ?? 'application/octet-stream',
      }),
    );

    relativePaths.set(key, uploaded.relativePath);

    return uploaded.relativePath;
  }

  /**
   * Скачивает одну картинку и кладёт её в мир.
   *
   * @param reference - ссылка из документа
   */
  async function download(reference: string): Promise<void> {
    const address = parseWebAddress(reference);

    if (!address) {
      throw new Error('адрес не подходит: нужен https и обычный сайт');
    }

    const image = await loadWebImage(address);

    const segments = address.pathname
      .replace(/\.[a-z0-9]+$/i, '')
      .split('/')
      .filter(Boolean)
      .map(decodeSegment);

    await store(
      reference,
      `web/${address.hostname}/${segments.join('/') || 'image'}.${image.extension}`,
      image.data,
    );
  }

  /**
   * Скачивает список картинок в несколько потоков.
   *
   * @param references - ссылки
   * @param onProgress - сколько готово
   */
  async function downloadWeb(
    references: readonly string[],
    onProgress: (done: number, total: number) => void,
  ): Promise<void> {
    const queue = [...new Set(references.map((entry) => entry.trim()))];
    const total = queue.length;
    let doneCount = 0;
    let connectionFailures = 0;

    /** Берёт ссылки из очереди, пока они есть. */
    async function work(): Promise<void> {
      for (
        let reference = queue.shift();
        reference !== undefined;
        reference = queue.shift()
      ) {
        try {
          if (connectionFailures >= MAX_CONNECTION_FAILURES) {
            throw new Error('скачивание остановлено: сайт не отвечает');
          }

          await download(reference);
          connectionFailures = 0;
        } catch (error) {
          if (error instanceof ConnectionError) {
            connectionFailures++;
          }

          webFailures.set(
            reference,
            error instanceof Error ? error.message : String(error),
          );
        }

        doneCount++;
        onProgress(doneCount, total);
      }
    }

    await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, work));
  }

  return {
    failures,
    webFailures,
    downloadWeb,
    read: async (reference) => {
      const path = resolveModuleFile(reference, loaded.manifest, paths);

      const data =
        path && isImagePath(path) ? await loaded.files.read(path) : undefined;

      if (!data) {
        failures.add(reference);
      }

      return data && new Uint8Array(data);
    },
    storeCreated: (path, data) => store(`created:${path}`, path, data),
    isAvailable: (reference) => {
      const path = resolveModuleFile(reference, loaded.manifest, paths);

      return path !== undefined && isImagePath(path);
    },
    countUploaded: () => relativePaths.size,
    upload: async (reference) => {
      const downloaded = relativePaths.get(reference.trim());

      if (downloaded && isWebReference(reference)) {
        return downloaded;
      }

      const path = resolveModuleFile(reference, loaded.manifest, paths);

      if (!path) {
        failures.add(reference);

        return undefined;
      }

      const pending = uploads.get(path) ?? send(path);

      uploads.set(path, pending);

      try {
        return await pending;
      } catch (error) {
        failures.add(
          `${reference} — ${error instanceof Error ? error.message : String(error)}`,
        );

        return undefined;
      }
    },
    addressOf: (reference) => {
      const downloaded = relativePaths.get(reference.trim());

      if (downloaded && isWebReference(reference)) {
        return toWorldAddress(downloaded);
      }

      const path = resolveModuleFile(reference, loaded.manifest, paths);

      const relativePath =
        path && isImagePath(path) ? relativePaths.get(path) : undefined;

      return relativePath ? toWorldAddress(relativePath) : undefined;
    },
  };
}
