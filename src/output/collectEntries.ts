/**
 * Документы D&D 5e → записи компендиума по разделам.
 *
 * @module output/collectEntries
 */

import type { Entry, EntryContext } from '@/dnd5e/types';
import type { FoundryDocument } from '@/foundry/packs';
import type { JsonRecord } from '@/util/json';

import { convertCreature } from '@/dnd5e/creature';
import { convertItem, readSystem } from '@/dnd5e/item';
import { convertSpell } from '@/dnd5e/spell';
import { pick, pickString } from '@/util/json';

/** Раздел пака */
export type SectionId =
  | 'creatures'
  | 'spells'
  | 'weapons'
  | 'equipment'
  | 'tools'
  | 'feats';

/** Раздел записи по её виду */
const SECTION_BY_TYPE: Readonly<Record<Entry['type'], SectionId>> = {
  creature: 'creatures',
  spell: 'spells',
  weapon: 'weapons',
  equipment: 'equipment',
  tool: 'tools',
  feat: 'feats',
};

/** Подписи видов, которым нет места в компендиуме */
const UNSUPPORTED_LABELS: Readonly<Record<string, string>> = {
  character: 'персонажи игроков',
  vehicle: 'транспорт',
  group: 'группы существ',
  encounter: 'группы существ',
  class: 'классы',
  subclass: 'подклассы',
  race: 'виды',
  background: 'предыстории',
  facility: 'бастионы',
};

/** Записи и всё, о чём надо сказать мастеру */
export interface CollectedEntries {
  /** Записи по разделам */
  sections: Map<SectionId, Entry[]>;
  /** Что пропущено: подпись → количество */
  unsupported: Map<string, number>;
  /** Сколько записей с уроном, который остался только в описании */
  incompleteDamage: number;
  /** Документы, на которых конвертация сорвалась */
  failures: string[];
}

/**
 * Проверяет по данным, что документ сделан для dnd5e.
 *
 * Старые манифесты систему пака не указывают, а виды `npc`, `spell` и `weapon`
 * есть и в других системах.
 *
 * @param document - документ Actor или Item
 * @returns true, если поля похожи на dnd5e
 */
export function looksLikeDnd5e(document: FoundryDocument): boolean {
  const system = readSystem(document.data);

  if (document.kind === 'Actor') {
    return (
      typeof pick(system, 'abilities.str.value') === 'number'
      && pick(system, 'attributes.hp') !== undefined
      && pick(system, 'details') !== undefined
    );
  }

  return (
    typeof pick(system, 'description.value') === 'string'
    // Поля Pathfinder 2e: там те же названия видов
    && pick(system, 'traits.rarity') === undefined
    && pick(system, 'level.value') === undefined
    && pick(system, 'rules') === undefined
  );
}

/**
 * Превращает один документ.
 *
 * @param document - документ
 * @param context - окружение
 * @returns запись или undefined, если такой вид не поддержан
 */
function convertDocument(
  document: FoundryDocument,
  context: EntryContext,
): { entry: Entry; skippedDamage: number } | undefined {
  const kind = pickString(document.data, 'type');

  if (document.kind === 'Actor') {
    return kind === 'npc' ? convertCreature(document.data, context) : undefined;
  }

  return kind === 'spell'
    ? convertSpell(document.data, context)
    : convertItem(document.data, context);
}

/**
 * Собирает записи.
 *
 * @param documents - документы Actor и Item системы dnd5e
 * @param context - окружение
 * @returns записи по разделам
 */
export function collectEntries(
  documents: readonly FoundryDocument[],
  context: EntryContext,
): CollectedEntries {
  const sections = new Map<SectionId, Entry[]>();
  const unsupported = new Map<string, number>();
  const failures: string[] = [];
  let incompleteDamage = 0;

  for (const document of documents) {
    const name = documentName(document.data);

    try {
      const converted = convertDocument(document, context);

      if (!converted) {
        const kind = pickString(document.data, 'type');
        const label = UNSUPPORTED_LABELS[kind] ?? `вид «${kind}»`;

        unsupported.set(label, (unsupported.get(label) ?? 0) + 1);

        continue;
      }

      const section = SECTION_BY_TYPE[converted.entry.type];
      const entries = sections.get(section) ?? [];

      entries.push(converted.entry);
      sections.set(section, entries);

      if (converted.skippedDamage > 0) {
        incompleteDamage++;
      }
    } catch (error) {
      failures.push(
        `${name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { sections, unsupported, incompleteDamage, failures };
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
