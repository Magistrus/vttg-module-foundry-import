/**
 * Распаковка Snappy (сырой формат блока, как в таблицах LevelDB).
 *
 * @module leveldb/snappy
 */

import { readVarint } from './varint';

/** Предел распакованного блока: у LevelDB блоки по 4 КБ, запас — на большой документ */
const MAX_BLOCK_BYTES = 256 * 1024 * 1024;

/**
 * Распаковывает блок Snappy.
 *
 * @param input - сжатые данные
 * @returns исходные данные
 * @throws Error если данные повреждены
 */
export function decompressSnappy(input: Uint8Array): Uint8Array {
  const header = readVarint(input, 0);

  if (header.value > MAX_BLOCK_BYTES) {
    throw new Error('Snappy: блок слишком большой');
  }

  const output = new Uint8Array(header.value);
  let inputOffset = header.next;
  let outputOffset = 0;

  /**
   * Читает число little-endian и сдвигает позицию.
   *
   * @param byteCount - сколько байт
   * @returns число
   */
  function readLittleEndian(byteCount: number): number {
    let value = 0;

    for (let i = 0; i < byteCount; i++) {
      value += (input[inputOffset + i] ?? 0) * 2 ** (8 * i);
    }

    inputOffset += byteCount;

    return value;
  }

  while (inputOffset < input.length) {
    const tag = input[inputOffset++] ?? 0;
    const kind = tag & 3;

    if (kind === 0) {
      const shortLength = tag >> 2;

      const length =
        (shortLength < 60 ? shortLength : readLittleEndian(shortLength - 59)) + 1;

      if (
        inputOffset + length > input.length
        || outputOffset + length > output.length
      ) {
        throw new Error('Snappy: данные повреждены');
      }

      output.set(input.subarray(inputOffset, inputOffset + length), outputOffset);
      inputOffset += length;
      outputOffset += length;

      continue;
    }

    const length = kind === 1 ? ((tag >> 2) & 7) + 4 : (tag >> 2) + 1;

    const distance =
      kind === 1
        ? ((tag >> 5) << 8) + readLittleEndian(1)
        : readLittleEndian(kind === 2 ? 2 : 4);

    if (
      distance === 0
      || distance > outputOffset
      || outputOffset + length > output.length
    ) {
      throw new Error('Snappy: данные повреждены');
    }

    // Побайтно: копия может перекрывать саму себя (повтор короткого узора).
    for (let i = 0; i < length; i++) {
      output[outputOffset] = output[outputOffset - distance] ?? 0;
      outputOffset++;
    }
  }

  if (outputOffset !== output.length) {
    throw new Error('Snappy: данные повреждены');
  }

  return output;
}
