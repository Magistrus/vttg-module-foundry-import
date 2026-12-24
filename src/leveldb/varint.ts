/**
 * Числа переменной длины и байтовые утилиты LevelDB.
 *
 * @module leveldb/varint
 */

/** Прочитанное число и позиция следующего байта */
export interface VarintResult {
  /** Значение */
  value: number;
  /** Позиция после числа */
  next: number;
}

/**
 * Читает varint. Умножение вместо сдвига: смещения бывают больше 32 бит.
 *
 * @param bytes - данные
 * @param offset - откуда читать
 * @returns число и следующая позиция
 * @throws Error если число не закончилось
 */
export function readVarint(bytes: Uint8Array, offset: number): VarintResult {
  let value = 0;
  let multiplier = 1;

  for (let i = offset; i < offset + 10; i++) {
    const byte = bytes[i];

    if (byte === undefined) {
      break;
    }

    value += (byte & 0x7f) * multiplier;

    if (byte < 0x80) {
      return { value, next: i + 1 };
    }

    multiplier *= 128;
  }

  throw new Error('LevelDB: данные повреждены');
}

/**
 * Создаёт DataView поверх того же куска памяти.
 *
 * @param bytes - данные
 * @returns представление для чтения чисел
 */
export function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
