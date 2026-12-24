/**
 * Чтение модуля Foundry целиком: манифест и документы паков.
 *
 * @module import/loadModule
 */

import type { ModuleFiles } from '@/archive/moduleFiles';
import type { FoundryManifest, FoundryPack } from '@/foundry/manifest';
import type { FoundryDocument } from '@/foundry/packs';

import { listJournalImages } from '@/convert/journal';
import { isWebReference } from '@/foundry/assetPath';
import { listHtmlImages } from '@/foundry/text';
import { parseManifest } from '@/foundry/manifest';
import { readPack } from '@/foundry/packs';
import { looksLikeDnd5e } from '@/output/collectEntries';
import { pickList, pickString } from '@/util/json';

/** Ключ системы D&D 5e в Foundry */
const DND5E_SYSTEM = 'dnd5e';

/** Куда попадает документ */
export type Destination =
  | 'scenes'
  | 'journals'
  | 'tables'
  | 'compendium'
  | 'unsupported';

/** Пак вместе с документами */
export interface LoadedPack {
  /** Описание из манифеста */
  pack: FoundryPack;
  /** Документы */
  documents: FoundryDocument[];
  /** Сколько документов куда попадёт */
  counts: Record<Destination, number>;
  /** Сколько фишек расставлено на сценах пака */
  tokenCount: number;
  /** Картинки журналов и таблиц, которых в модуле нет, а есть ссылка */
  webImages: string[];
  /** Почему пак не прочитан */
  error?: string;
}

/** Прочитанный модуль */
export interface LoadedModule {
  /** Файлы */
  files: ModuleFiles;
  /** Манифест */
  manifest: FoundryManifest;
  /** Паки */
  packs: LoadedPack[];
}

/**
 * Решает, куда попадёт документ.
 *
 * @param document - документ
 * @param packSystem - система пака; '' — не указана
 * @returns назначение
 */
export function chooseDestination(
  document: FoundryDocument,
  packSystem: string,
): Destination {
  switch (document.kind) {
    case 'Scene':
      return 'scenes';
    case 'JournalEntry':
      return 'journals';
    case 'RollTable':
      return 'tables';
    case 'Actor':
    case 'Item':
      return (packSystem ? packSystem === DND5E_SYSTEM : looksLikeDnd5e(document))
        ? 'compendium'
        : 'unsupported';
    default:
      return 'unsupported';
  }
}

/**
 * Считает документы пака по назначениям.
 *
 * @param documents - документы
 * @param packSystem - система пака
 * @returns количества
 */
function countDestinations(
  documents: readonly FoundryDocument[],
  packSystem: string,
): Record<Destination, number> {
  const counts: Record<Destination, number> = {
    scenes: 0,
    journals: 0,
    tables: 0,
    compendium: 0,
    unsupported: 0,
  };

  for (const document of documents) {
    counts[chooseDestination(document, packSystem)]++;
  }

  return counts;
}

/**
 * Перечисляет картинки журналов и таблиц, лежащие в интернете.
 *
 * @param documents - документы пака
 * @returns ссылки без повторов
 */
function listWebImages(documents: readonly FoundryDocument[]): string[] {
  const references = documents.flatMap(({ kind, data }) => {
    if (kind === 'JournalEntry') {
      return listJournalImages(data);
    }

    return kind === 'RollTable'
      ? listHtmlImages(pickString(data, 'description'))
      : [];
  });

  return [
    ...new Set(
      references.map((entry) => entry.trim()).filter(isWebReference),
    ),
  ];
}

/**
 * Читает модуль. Сломанный пак не мешает остальным.
 *
 * @param files - файлы модуля
 * @param onPack - сообщает, какой пак читается
 * @returns модуль
 * @throws Error если манифест не читается
 */
export async function loadModule(
  files: ModuleFiles,
  onPack: (label: string, progress: number) => void = () => {},
): Promise<LoadedModule> {
  const manifestData = await files.read(files.manifestName);

  const manifest = parseManifest(
    new TextDecoder().decode(manifestData),
    files.manifestName,
  );

  const packs: LoadedPack[] = [];

  for (const [index, pack] of manifest.packs.entries()) {
    onPack(pack.label, index / manifest.packs.length);

    try {
      const documents = await readPack(files, pack);

      packs.push({
        pack,
        documents,
        counts: countDestinations(documents, pack.system),
        tokenCount: documents
          .filter((document) => document.kind === 'Scene')
          .reduce(
            (sum, scene) => sum + pickList(scene.data, 'tokens').length,
            0,
          ),
        webImages: listWebImages(documents),
      });
    } catch (error) {
      packs.push({
        pack,
        documents: [],
        counts: countDestinations([], pack.system),
        tokenCount: 0,
        webImages: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { files, manifest, packs };
}
