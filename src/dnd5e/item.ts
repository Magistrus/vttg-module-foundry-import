/**
 * Общее чтение документов Foundry (dnd5e): данные, свойства, поля записи.
 *
 * @module dnd5e/item
 */

import type { JsonRecord } from '@/util/json';
import type { EntryBase } from './types';

import { isRecord, pick, pickString, pickStrings } from '@/util/json';

/**
 * Достаёт данные документа: `system`, а до версии 10 — `data`.
 *
 * @param document - документ Foundry
 * @returns данные системы
 */
export function readSystem(document: JsonRecord): JsonRecord {
  const system = isRecord(document.system) ? document.system : document.data;

  return isRecord(system) ? system : {};
}

/**
 * Собирает поля, общие для всех записей.
 *
 * @param document - документ
 * @param description - описание, Markdown
 * @returns общие поля; `id` существу проставит хост
 */
export function buildEntryBase(
  document: JsonRecord,
  description: string,
): EntryBase {
  const name = pickString(document, 'name') || 'Без названия';

  return {
    id: '',
    name,
    // Название без кириллицы — уже английское
    ...(/[а-яё]/i.test(name) ? {} : { nameEn: name }),
    description,
    isSRD: false,
    isReadOnly: true,
  };
}

/**
 * Читает свойства предмета в обеих формах: список и «ключ → да/нет».
 *
 * @param system - данные предмета
 * @returns ключи свойств Foundry
 */
export function readProperties(system: JsonRecord): string[] {
  const raw = system.properties;

  if (isRecord(raw)) {
    return Object.keys(raw).filter((key) => raw[key] === true);
  }

  return pickStrings(system, 'properties');
}

/**
 * Проверяет, что предмет надет.
 *
 * @param document - документ Item
 * @returns true для надетого
 */
export function isEquipped(document: JsonRecord): boolean {
  return pick(readSystem(document), 'equipped') === true;
}
