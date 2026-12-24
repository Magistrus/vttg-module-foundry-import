/**
 * Манифест модуля Foundry: название, паки, скрипты.
 *
 * @module foundry/manifest
 */

import type { JsonRecord } from '@/util/json';

import {
  isRecord,
  pick,
  pickList,
  pickString,
  pickStrings,
} from '@/util/json';

/** Пак документов из манифеста */
export interface FoundryPack {
  /** Ключ пака */
  name: string;
  /** Подпись */
  label: string;
  /** Путь от корня модуля, без ведущего `./` и хвостового слэша */
  path: string;
  /** Вид документов (`Actor`, `Item`, `Scene`…) */
  type: string;
  /** Игровая система документов; '' — не указана */
  system: string;
}

/** Модуль Foundry */
export interface FoundryManifest {
  /** Ключ модуля — первый сегмент путей к его файлам (`modules/<id>/…`) */
  id: string;
  /** Название */
  title: string;
  /** Версия */
  version: string;
  /** Авторы через запятую */
  authors: string;
  /** Вид пакета: определяет начало путей к его файлам */
  packageKind: 'modules' | 'systems' | 'worlds';
  /** Паки */
  packs: FoundryPack[];
  /** Сколько файлов кода подключает модуль */
  scriptCount: number;
  /** Платный модуль с привязкой к аккаунту Foundry */
  isProtected: boolean;
}

/**
 * Собирает имена авторов из обеих форм манифеста.
 *
 * @param raw - манифест
 * @returns имена через запятую
 */
function readAuthors(raw: JsonRecord): string {
  const names = pickList(raw, 'authors')
    .map((author) =>
      typeof author === 'string' ? author : pickString(author, 'name'),
    )
    .filter(Boolean);

  return names.length > 0 ? names.join(', ') : pickString(raw, 'author');
}

/**
 * Разбирает манифест.
 *
 * @param text - содержимое `module.json`
 * @param fileName - имя файла манифеста
 * @returns сведения о модуле
 * @throws Error если файл не читается или не похож на манифест Foundry
 */
export function parseManifest(text: string, fileName: string): FoundryManifest {
  let raw: unknown;

  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`${fileName} повреждён: это не JSON`);
  }

  if (!isRecord(raw)) {
    throw new Error(`${fileName} не похож на манифест Foundry VTT`);
  }

  // До версии 10 ключ модуля лежал в `name`, а `id` не было.
  const id = pickString(raw, 'id', 'name');

  if (!id) {
    throw new Error(`В ${fileName} нет id модуля`);
  }

  // У модуля VTTG манифест называется так же, но блок `client` есть только у него.
  if (isRecord(raw.client) && pick(raw, 'apiVersion') !== undefined) {
    throw new Error('Это уже модуль VTTG — конвертировать его не нужно');
  }

  const manifestSystem =
    fileName === 'system.json'
      ? id
      : pickString(raw, 'system', 'relationships.systems.0.id')
        || pickString(pickList(raw, 'relationships.systems')[0], 'id');

  const packs = pickList(raw, 'packs').flatMap((entry): FoundryPack[] => {
    const name = pickString(entry, 'name');
    const path = pickString(entry, 'path') || (name ? `packs/${name}` : '');

    if (!path) {
      return [];
    }

    return [
      {
        name: name || path,
        label: pickString(entry, 'label') || name || path,
        path: path.replace(/^(?:\.?\/)+/, '').replace(/\/+$/, ''),
        type: pickString(entry, 'type', 'entity'),
        system: pickString(entry, 'system') || manifestSystem,
      },
    ];
  });

  return {
    id,
    title: pickString(raw, 'title') || id,
    version: pickString(raw, 'version') || '1.0.0',
    authors: readAuthors(raw),
    packageKind:
      fileName === 'system.json'
        ? 'systems'
        : fileName === 'world.json'
          ? 'worlds'
          : 'modules',
    packs,
    scriptCount:
      pickStrings(raw, 'esmodules').length + pickStrings(raw, 'scripts').length,
    isProtected: pick(raw, 'protected') === true,
  };
}
