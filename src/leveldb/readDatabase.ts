/**
 * Чтение базы LevelDB целиком: так Foundry хранит паки с версии 11.
 *
 * Готового читателя для браузера нет (библиотеки зовут нативный код), а нужна
 * нам одна операция — отдать все живые записи. Поэтому манифест базы и уровни
 * не разбираются: читаются ВСЕ таблицы и журналы, а из версий одного ключа
 * побеждает запись с большим порядковым номером, как и в самой LevelDB.
 * Устаревший файл, который база ещё не удалила, результат не портит: его записи
 * старше.
 *
 * @module leveldb/readDatabase
 */

import { decompressSnappy } from './snappy';
import { readVarint, viewOf } from './varint';

/** Размер хвоста таблицы */
const FOOTER_BYTES = 48;

/** Магическое число таблицы: младшие и старшие 32 бита */
const TABLE_MAGIC_LOW = 0x8b80fb57;
const TABLE_MAGIC_HIGH = 0xdb477524;

/** Блок журнала */
const LOG_BLOCK_BYTES = 32 * 1024;

/** Заголовок записи журнала: crc (4), длина (2), вид (1) */
const LOG_HEADER_BYTES = 7;

/** Заголовок пакета записей: номер (8), количество (4) */
const BATCH_HEADER_BYTES = 12;

/** Виды кусков записи журнала */
const LOG_FULL = 1;
const LOG_FIRST = 2;
const LOG_MIDDLE = 3;
const LOG_LAST = 4;

/** Вид записи «значение»; 0 — «удалено» */
const VALUE_TYPE = 1;

/** Последняя известная версия ключа */
interface Version {
  /** Порядковый номер */
  sequence: number;
  /** Значение; null — ключ удалён */
  value: Uint8Array | null;
}

/** Файл базы */
export interface DatabaseFile {
  /** Имя без папки (`000005.ldb`) */
  name: string;
  /** Содержимое */
  data: Uint8Array;
}

/** Накопитель версий по ключам */
class VersionStore {
  private readonly versions = new Map<string, Version>();

  private readonly decoder = new TextDecoder();

  /**
   * Запоминает версию, если она новее известной.
   *
   * @param key - байты ключа
   * @param sequence - порядковый номер
   * @param value - значение или null для удаления
   */
  put(key: Uint8Array, sequence: number, value: Uint8Array | null): void {
    const name = this.decoder.decode(key);
    const known = this.versions.get(name);

    if (!known || sequence >= known.sequence) {
      this.versions.set(name, { sequence, value });
    }
  }

  /**
   * Отдаёт живые записи.
   *
   * @returns ключ → текст значения
   */
  entries(): Map<string, string> {
    const result = new Map<string, string>();

    for (const [key, version] of this.versions) {
      if (version.value) {
        result.set(key, this.decoder.decode(version.value));
      }
    }

    return result;
  }
}

/**
 * Читает блок таблицы вместе с распаковкой.
 *
 * @param table - файл таблицы
 * @param offset - начало блока
 * @param size - длина без хвоста
 * @returns содержимое блока
 */
function readBlock(
  table: Uint8Array,
  offset: number,
  size: number,
): Uint8Array {
  if (offset + size >= table.length) {
    throw new Error('LevelDB: таблица обрезана');
  }

  const content = table.subarray(offset, offset + size);
  const compression = table[offset + size];

  if (compression === 0) {
    return content;
  }

  if (compression === 1) {
    return decompressSnappy(content);
  }

  throw new Error(`LevelDB: неизвестное сжатие (${compression})`);
}

/**
 * Обходит записи блока; ключи в нём хранятся как «общее начало + хвост».
 *
 * @param block - содержимое блока
 * @param visit - обработчик пары
 */
function forEachBlockEntry(
  block: Uint8Array,
  visit: (key: Uint8Array, value: Uint8Array) => void,
): void {
  if (block.length < 4) {
    throw new Error('LevelDB: пустой блок');
  }

  const restartCount = viewOf(block).getUint32(block.length - 4, true);
  const end = block.length - 4 - restartCount * 4;
  let key = new Uint8Array(0);
  let offset = 0;

  while (offset < end) {
    const shared = readVarint(block, offset);
    const unshared = readVarint(block, shared.next);
    const valueLength = readVarint(block, unshared.next);
    const keyStart = valueLength.next;
    const valueStart = keyStart + unshared.value;

    const nextKey = new Uint8Array(shared.value + unshared.value);

    nextKey.set(key.subarray(0, shared.value));
    nextKey.set(block.subarray(keyStart, valueStart), shared.value);
    key = nextKey;
    offset = valueStart + valueLength.value;

    if (offset > end) {
      throw new Error('LevelDB: блок повреждён');
    }

    visit(key, block.subarray(valueStart, offset));
  }
}

/**
 * Читает таблицу (`.ldb`, `.sst`).
 *
 * @param table - содержимое файла
 * @param store - накопитель
 */
function readTable(table: Uint8Array, store: VersionStore): void {
  if (table.length < FOOTER_BYTES) {
    throw new Error('LevelDB: таблица обрезана');
  }

  const footer = table.subarray(table.length - FOOTER_BYTES);
  const footerView = viewOf(footer);

  if (
    footerView.getUint32(40, true) !== TABLE_MAGIC_LOW
    || footerView.getUint32(44, true) !== TABLE_MAGIC_HIGH
  ) {
    throw new Error('LevelDB: файл не похож на таблицу');
  }

  // В хвосте два указателя: на служебный индекс (не нужен) и на индекс данных.
  const metaOffset = readVarint(footer, 0);
  const metaSize = readVarint(footer, metaOffset.next);
  const indexOffset = readVarint(footer, metaSize.next);
  const indexSize = readVarint(footer, indexOffset.next);

  forEachBlockEntry(
    readBlock(table, indexOffset.value, indexSize.value),
    (_lastKey, handle) => {
      const blockOffset = readVarint(handle, 0);
      const blockSize = readVarint(handle, blockOffset.next);

      forEachBlockEntry(
        readBlock(table, blockOffset.value, blockSize.value),
        (internalKey, value) => {
          // Последние 8 байт ключа: вид записи (1) и порядковый номер (7).
          const split = internalKey.length - 8;
          const trailer = viewOf(internalKey.subarray(split));
          const low = trailer.getUint32(0, true);
          const high = trailer.getUint32(4, true);

          store.put(
            internalKey.subarray(0, split),
            Math.floor(low / 256) + high * 2 ** 24,
            (low & 0xff) === VALUE_TYPE ? value : null,
          );
        },
      );
    },
  );
}

/**
 * Применяет пакет записей из журнала.
 *
 * @param batch - содержимое пакета
 * @param store - накопитель
 */
function readBatch(batch: Uint8Array, store: VersionStore): void {
  if (batch.length < BATCH_HEADER_BYTES) {
    return;
  }

  const view = viewOf(batch);

  let sequence =
    view.getUint32(0, true) + view.getUint32(4, true) * 2 ** 32;

  let offset = BATCH_HEADER_BYTES;

  while (offset < batch.length) {
    const isValue = batch[offset] === VALUE_TYPE;
    const keyLength = readVarint(batch, offset + 1);
    const keyEnd = keyLength.next + keyLength.value;
    const key = batch.subarray(keyLength.next, keyEnd);

    if (isValue) {
      const valueLength = readVarint(batch, keyEnd);

      offset = valueLength.next + valueLength.value;
      store.put(key, sequence, batch.subarray(valueLength.next, offset));
    } else {
      offset = keyEnd;
      store.put(key, sequence, null);
    }

    sequence++;
  }
}

/**
 * Читает журнал (`.log`) — то, что ещё не попало в таблицы.
 *
 * Оборванный хвост — обычное дело после закрытия программы: LevelDB его
 * отбрасывает, и мы тоже.
 *
 * @param log - содержимое файла
 * @param store - накопитель
 */
function readLog(log: Uint8Array, store: VersionStore): void {
  const view = viewOf(log);
  let fragments: Uint8Array[] = [];
  let offset = 0;

  while (offset + LOG_HEADER_BYTES <= log.length) {
    const blockLeft = LOG_BLOCK_BYTES - (offset % LOG_BLOCK_BYTES);

    if (blockLeft < LOG_HEADER_BYTES) {
      offset += blockLeft;

      continue;
    }

    const length = view.getUint16(offset + 4, true);
    const kind = log[offset + 6] ?? 0;
    const start = offset + LOG_HEADER_BYTES;

    if (kind === 0 && length === 0) {
      // Заранее выделенное место, заполненное нулями
      offset += blockLeft;

      continue;
    }

    if (kind > LOG_LAST || start + length > log.length) {
      return;
    }

    const fragment = log.subarray(start, start + length);

    offset = start + length;

    if (kind === LOG_FULL || kind === LOG_FIRST) {
      fragments = [];
    }

    if (kind !== LOG_FULL && kind !== LOG_FIRST && fragments.length === 0) {
      continue;
    }

    fragments.push(fragment);

    if (kind === LOG_MIDDLE || kind === LOG_FIRST) {
      continue;
    }

    readBatch(concatenate(fragments), store);
    fragments = [];
  }
}

/**
 * Склеивает куски в один массив.
 *
 * @param parts - куски
 * @returns общий массив
 */
function concatenate(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );

  let offset = 0;

  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }

  return result;
}

/**
 * Проверяет, что файл хранит данные базы.
 *
 * @param name - имя файла
 * @returns true для таблиц и журналов записи
 */
export function isDatabaseFile(name: string): boolean {
  return /^\d+\.(?:ldb|sst|log)$/i.test(name);
}

/**
 * Читает все живые записи базы.
 *
 * @param files - файлы из папки базы (лишние пропускаются)
 * @returns ключ → текст значения
 * @throws Error если таблица повреждена
 */
export function readDatabase(
  files: readonly DatabaseFile[],
): Map<string, string> {
  const store = new VersionStore();

  for (const file of files) {
    if (!isDatabaseFile(file.name)) {
      continue;
    }

    if (file.name.toLowerCase().endsWith('.log')) {
      readLog(file.data, store);
    } else {
      readTable(file.data, store);
    }
  }

  return store.entries();
}
