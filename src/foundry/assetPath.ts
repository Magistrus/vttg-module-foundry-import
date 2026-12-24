/**
 * Ссылки документов на файлы модуля.
 *
 * @module foundry/assetPath
 */

import type { FoundryManifest } from './manifest';

import { slugify } from '@/util/slug';

/** Картинки, которые VTTG показывает (SVG он не принимает) */
const IMAGE_PATTERN = /\.(?:png|jpe?g|webp|gif)$/i;

/** Видео, которое годится фоном сцены */
const VIDEO_PATTERN = /\.(?:webm|mp4|m4v)$/i;

/**
 * Находит файл модуля, на который ведёт ссылка.
 *
 * Ссылки бывают закодированными (`%20`), с `?…` в хвосте и с путём ДРУГОГО
 * пакета (`icons/svg/…` ядра, `systems/dnd5e/…`) — у последних файла в модуле
 * нет, и ответ — undefined.
 *
 * @param reference - ссылка из документа
 * @param manifest - модуль
 * @param paths - файлы модуля
 * @returns путь внутри модуля или undefined
 */
export function resolveModuleFile(
  reference: string,
  manifest: Pick<FoundryManifest, 'id' | 'packageKind'>,
  paths: ReadonlySet<string>,
): string | undefined {
  const prefix = `${manifest.packageKind}/${manifest.id}/`;
  const clean = reference.trim().replace(/^\/+/, '');

  if (!clean.startsWith(prefix)) {
    return undefined;
  }

  const withoutQuery = clean.slice(prefix.length);

  if (withoutQuery.includes('*')) {
    return findByMask(withoutQuery, paths);
  }

  const variants = [withoutQuery, withoutQuery.replace(/[?#].*$/, '')];

  for (const variant of variants) {
    if (paths.has(variant)) {
      return variant;
    }

    try {
      const decoded = decodeURIComponent(variant);

      if (paths.has(decoded)) {
        return decoded;
      }
    } catch {
      // Одиночный «%» в имени файла — это не кодирование
    }
  }

  return undefined;
}

/**
 * Находит первый файл по маске (`tokens/orc*.webp`).
 *
 * Так Foundry задаёт фишку со случайной картинкой; в VTTG картинка одна.
 *
 * @param mask - путь со звёздочками
 * @param paths - файлы модуля
 * @returns путь внутри модуля или undefined
 */
function findByMask(
  mask: string,
  paths: ReadonlySet<string>,
): string | undefined {
  let decoded = mask;

  try {
    decoded = decodeURIComponent(mask);
  } catch {
    // Одиночный «%» в имени файла — это не кодирование
  }

  const pattern = new RegExp(
    `^${decoded
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*')}$`,
  );

  return [...paths].filter((path) => pattern.test(path)).sort()[0];
}

/**
 * Проверяет, что ссылка ведёт в интернет, а не на файл модуля.
 *
 * @param reference - ссылка из документа
 * @returns true для `http(s)://…`
 */
export function isWebReference(reference: string): boolean {
  return /^https?:\/\//i.test(reference.trim());
}

/**
 * Проверяет, что файл — картинка, которую примет VTTG.
 *
 * @param path - путь
 * @returns true для растровой картинки
 */
export function isImagePath(path: string): boolean {
  return IMAGE_PATTERN.test(path);
}

/**
 * Проверяет, что файл — видео.
 *
 * @param path - путь
 * @returns true для видео
 */
export function isVideoPath(path: string): boolean {
  return VIDEO_PATTERN.test(path);
}

/**
 * Приводит путь файла к латинице.
 *
 * @param path - путь в модуле Foundry
 * @returns путь
 */
function toAssetPath(path: string): string {
  const extension = /\.[a-z0-9]+$/i.exec(path)?.[0].toLowerCase() ?? '';

  const segments = path
    .slice(0, path.length - extension.length)
    .split('/')
    .map((segment) => slugify(segment) || 'file');

  return `${segments.join('/')}${extension}`;
}

/**
 * Выдаёт файлу свободный путь: после приведения к латинице разные имена могут
 * совпасть.
 *
 * @param path - путь в модуле Foundry
 * @param taken - занятые пути; пополняется
 * @returns путь латиницей
 */
export function claimAssetPath(path: string, taken: Set<string>): string {
  const wanted = toAssetPath(path);
  const extension = /\.[a-z0-9]+$/.exec(wanted)?.[0] ?? '';
  const base = wanted.slice(0, wanted.length - extension.length);
  let candidate = wanted;

  for (let attempt = 2; taken.has(candidate); attempt++) {
    candidate = `${base}-${attempt}${extension}`;
  }

  taken.add(candidate);

  return candidate;
}
