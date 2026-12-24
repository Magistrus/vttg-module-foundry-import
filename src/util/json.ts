/**
 * Чтение полей из данных неизвестной формы.
 *
 * Документы Foundry меняли форму от версии к версии, а модули правят их руками,
 * поэтому ни одному полю верить нельзя: каждое чтение проверяет тип и отдаёт
 * запасное значение, а не роняет перенос целого пака.
 *
 * @module util/json
 */

/** Объект с неизвестными полями */
export type JsonRecord = Record<string, unknown>;

/**
 * Проверяет, что значение — обычный объект.
 *
 * @param value - проверяемое значение
 * @returns true для объекта, не массива и не null
 */
export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Достаёт вложенное значение по пути.
 *
 * @param source - исходное значение
 * @param path - путь через точку (`grid.size`)
 * @returns значение или undefined
 */
export function pick(source: unknown, path: string): unknown {
  let current: unknown = source;

  for (const key of path.split('.')) {
    if (!isRecord(current)) {
      return undefined;
    }

    current = current[key];
  }

  return current;
}

/**
 * Читает объект; всё остальное превращает в пустой.
 *
 * @param source - исходное значение
 * @param path - путь через точку
 * @returns объект
 */
export function pickRecord(source: unknown, path: string): JsonRecord {
  const value = pick(source, path);

  return isRecord(value) ? value : {};
}

/**
 * Читает строку. Число превращается в строку, остальное — в пустую.
 *
 * @param source - исходное значение
 * @param paths - пути по убыванию приоритета
 * @returns первая непустая строка или ''
 */
export function pickString(source: unknown, ...paths: string[]): string {
  for (const path of paths) {
    const value = pick(source, path);

    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }

  return '';
}

/**
 * Читает число; числовые строки тоже подходят (старые паки хранят цену строкой).
 *
 * @param source - исходное значение
 * @param paths - пути по убыванию приоритета
 * @returns первое конечное число или undefined
 */
export function pickNumber(
  source: unknown,
  ...paths: string[]
): number | undefined {
  for (const path of paths) {
    const value = pick(source, path);

    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return undefined;
}

/**
 * Читает список; объект «id → значение» превращается в список значений.
 *
 * @param source - исходное значение
 * @param path - путь через точку
 * @returns список (возможно, пустой)
 */
export function pickList(source: unknown, path: string): unknown[] {
  const value = pick(source, path);

  if (Array.isArray(value)) {
    return value;
  }

  return isRecord(value) ? Object.values(value) : [];
}

/**
 * Читает список строк, отбрасывая прочее.
 *
 * @param source - исходное значение
 * @param path - путь через точку
 * @returns непустые строки
 */
export function pickStrings(source: unknown, path: string): string[] {
  return pickList(source, path).filter(
    (entry): entry is string => typeof entry === 'string' && entry !== '',
  );
}
