/**
 * Чтение паков Foundry в список целых документов.
 *
 * Форматов два. До версии 11 пак — файл `.db`: по JSON на строку. С версии 11 —
 * папка LevelDB, где вложенные документы (страницы журнала, стены сцены,
 * предметы существа) лежат отдельными записями, а у родителя остались их id.
 *
 * @module foundry/packs
 */

import type { ModuleFiles } from '@/archive/moduleFiles';
import type { DatabaseFile } from '@/leveldb/readDatabase';
import type { JsonRecord } from '@/util/json';
import type { FoundryPack } from './manifest';

import { isDatabaseFile, readDatabase } from '@/leveldb/readDatabase';
import { isRecord, pickList, pickString } from '@/util/json';

/** Документ верхнего уровня */
export interface FoundryDocument {
  /** Вид: `Actor`, `Item`, `Scene`, `JournalEntry`, `RollTable`… */
  kind: string;
  /** Данные */
  data: JsonRecord;
}

/** Папка ключа LevelDB → вид документа */
const KIND_BY_COLLECTION: Readonly<Record<string, string>> = {
  actors: 'Actor',
  items: 'Item',
  scenes: 'Scene',
  journal: 'JournalEntry',
  tables: 'RollTable',
  macros: 'Macro',
  playlists: 'Playlist',
  cards: 'Cards',
  adventures: 'Adventure',
};

/** Поле приключения → вид документов в нём */
const ADVENTURE_FIELDS: Readonly<Record<string, string>> = {
  actors: 'Actor',
  items: 'Item',
  scenes: 'Scene',
  journal: 'JournalEntry',
  tables: 'RollTable',
  macros: 'Macro',
  playlists: 'Playlist',
  cards: 'Cards',
};

/**
 * Разбирает JSON-объект; битую запись пропускает.
 *
 * @param text - строка JSON
 * @returns объект или undefined
 */
function parseRecord(text: string): JsonRecord | undefined {
  try {
    const value: unknown = JSON.parse(text);

    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Читает старый пак `.db` (NeDB): журнал, где поздняя строка заменяет раннюю.
 *
 * @param text - содержимое файла
 * @param kind - вид документов из манифеста
 * @returns документы
 */
export function readNedb(text: string, kind: string): FoundryDocument[] {
  const byId = new Map<string, JsonRecord>();

  for (const line of text.split('\n')) {
    const data = line.trim() ? parseRecord(line) : undefined;
    const id = pickString(data, '_id');

    if (!data || !id) {
      continue;
    }

    if (data.$$deleted === true) {
      byId.delete(id);
    } else {
      byId.set(id, data);
    }
  }

  return [...byId.values()].map((data) => ({ kind, data }));
}

/**
 * Собирает документы из записей LevelDB.
 *
 * Ключ — `!<коллекция>!<id>`, у вложенных — `!actors.items!<id актёра>.<id
 * предмета>`. Порядок детей задаёт список id у родителя; дети, которых в списке
 * нет, — остатки удалённых и пропускаются.
 *
 * @param entries - ключ → JSON
 * @returns документы верхнего уровня
 */
export function assembleDocuments(
  entries: ReadonlyMap<string, string>,
): FoundryDocument[] {
  const records = new Map<string, JsonRecord>();

  for (const [key, text] of entries) {
    const data = parseRecord(text);

    if (data) {
      records.set(key, data);
    }
  }

  /**
   * Подставляет вложенные документы вместо их id.
   *
   * @param collection - путь коллекции (`actors.items`)
   * @param idPath - путь id (`<актёр>.<предмет>`)
   * @param data - документ
   * @returns документ с детьми
   */
  function hydrate(
    collection: string,
    idPath: string,
    data: JsonRecord,
  ): JsonRecord {
    const result: JsonRecord = { ...data };

    for (const [field, value] of Object.entries(data)) {
      const childCollection = `${collection}.${field}`;

      if (!childCollections.has(childCollection)) {
        continue;
      }

      // Одиночный вложенный документ (`delta` фишки) — id вместо списка
      if (typeof value === 'string') {
        const childPath = `${idPath}.${value}`;
        const child = records.get(`!${childCollection}!${childPath}`);

        result[field] = child
          ? hydrate(childCollection, childPath, child)
          : undefined;

        continue;
      }

      if (!Array.isArray(value)) {
        continue;
      }

      result[field] = value.flatMap((entry): unknown[] => {
        if (typeof entry !== 'string') {
          return [entry];
        }

        const childPath = `${idPath}.${entry}`;
        const child = records.get(`!${childCollection}!${childPath}`);

        return child ? [hydrate(childCollection, childPath, child)] : [];
      });
    }

    return result;
  }

  const childCollections = new Set(
    [...records.keys()].map((key) => key.split('!')[1] ?? ''),
  );

  return [...records].flatMap(([key, data]): FoundryDocument[] => {
    const [, collection = '', id = ''] = key.split('!');
    const kind = KIND_BY_COLLECTION[collection];

    return kind ? [{ kind, data: hydrate(collection, id, data) }] : [];
  });
}

/**
 * Раскладывает приключения на обычные документы.
 *
 * @param documents - документы пака
 * @returns документы без приключений
 */
export function unpackAdventures(
  documents: readonly FoundryDocument[],
): FoundryDocument[] {
  return documents.flatMap((document) => {
    if (document.kind !== 'Adventure') {
      return [document];
    }

    return Object.entries(ADVENTURE_FIELDS).flatMap(([field, kind]) =>
      pickList(document.data, field)
        .filter(isRecord)
        .map((data) => ({ kind, data })),
    );
  });
}

/**
 * Читает пак.
 *
 * @param files - файлы модуля
 * @param pack - описание пака
 * @returns документы; приключения уже разложены
 * @throws Error если файлов пака нет или они повреждены
 */
export async function readPack(
  files: ModuleFiles,
  pack: FoundryPack,
): Promise<FoundryDocument[]> {
  // Модуль обновили под версию 11, а в манифесте остался путь с `.db`: Foundry
  // в таком случае ищет папку без расширения — делаем так же.
  const folders = [pack.path, pack.path.replace(/\.db$/i, '')];

  for (const folder of new Set(folders)) {
    const names = files.paths
      .filter((path) => path.startsWith(`${folder}/`))
      .map((path) => path.slice(folder.length + 1))
      .filter(isDatabaseFile);

    if (names.length === 0) {
      continue;
    }

    const database: DatabaseFile[] = [];

    for (const name of names) {
      const data = await files.read(`${folder}/${name}`);

      if (data) {
        database.push({ name, data });
      }
    }

    return unpackAdventures(assembleDocuments(readDatabase(database)));
  }

  for (const path of [pack.path, `${pack.path}.db`]) {
    const data = files.paths.includes(path) ? await files.read(path) : undefined;

    if (data) {
      return unpackAdventures(
        readNedb(new TextDecoder().decode(data), pack.type),
      );
    }
  }

  throw new Error('файлов пака нет в модуле');
}

/**
 * Читает название документа.
 *
 * @param data - документ
 * @returns название
 */
export function documentName(data: JsonRecord): string {
  return pickString(data, 'name') || 'Без названия';
}
