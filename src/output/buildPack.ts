/**
 * Сборка модуля VTTG с компендиумом: zip, который ставится из архива.
 *
 * API модулей не умеет создавать предметы и существ в компендиуме, а
 * контентный модуль — родной для VTTG способ их привезти.
 *
 * @module output/buildPack
 */

import type { FoundryManifest } from '@/foundry/manifest';
import type { Zippable } from 'fflate';
import type { CollectedEntries, SectionId } from './collectEntries';

import { zipSync } from 'fflate';

import { claimUnique, slugify } from '@/util/slug';

/** Предел архива, который VTTG соглашается установить */
export const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024;

/** Система, для которой собран компендиум */
export const TARGET_SYSTEM = 'dnd5e-2024';

/** Предел ключа модуля VTTG — 64 символа вместе с приставкой */
const MODULE_ID_BODY_LENGTH = 50;

/** Манифесты разделов в порядке показа */
const SECTIONS: ReadonlyArray<{
  /** Папка раздела */
  id: SectionId;
  /** Остальной `section.json` */
  manifest: Record<string, unknown>;
}> = [
  {
    id: 'creatures',
    manifest: {
      name: 'Существа',
      icon: 'tabler:paw',
      dataKind: 'creature',
      view: {
        layout: 'filtered',
        groupBy: { path: 'system.challengeRating', format: 'challengeRating' },
        filters: [
          {
            id: 'type', label: 'Тип', type: 'enum', path: 'system.type',
            format: 'creatureType', style: 'list',
          },
        ],
      },
    },
  },
  {
    id: 'spells',
    manifest: {
      name: 'Заклинания',
      icon: 'tabler:sparkles',
      dataKind: 'spell',
      view: {
        layout: 'filtered',
        groupBy: { path: 'level', format: 'spellLevel' },
        filters: [
          {
            id: 'level', label: 'Круг', type: 'enum', path: 'level',
            format: 'spellLevel', style: 'badges',
          },
          {
            id: 'props', label: 'Свойства', type: 'toggles',
            toggles: [
              { label: 'Лечение', predicate: 'spellHealing' },
              { label: 'Концентрация', path: 'concentration' },
              { label: 'Ритуал', path: 'ritual' },
            ],
          },
        ],
      },
    },
  },
  {
    id: 'weapons',
    manifest: { name: 'Оружие', icon: 'tabler:sword', dataKind: 'weapon' },
  },
  {
    id: 'equipment',
    manifest: {
      name: 'Снаряжение', icon: 'tabler:briefcase', dataKind: 'equipment',
    },
  },
  {
    id: 'tools',
    manifest: { name: 'Инструменты', icon: 'tabler:tool', dataKind: 'tool' },
  },
  {
    id: 'feats',
    manifest: { name: 'Черты и умения', icon: 'tabler:star', dataKind: 'feat' },
  },
];

/** Готовый архив */
export interface BuiltPack {
  /** Имя файла */
  fileName: string;
  /** Содержимое */
  data: Uint8Array<ArrayBuffer>;
  /** Сколько записей в каждом разделе: подпись → количество */
  counts: Map<string, number>;
}

/**
 * Собирает ключ модуля VTTG.
 *
 * @param foundryId - ключ модуля Foundry
 * @returns ключ с приставкой: он не столкнётся с настоящим модулем VTTG
 */
export function buildModuleId(foundryId: string): string {
  return `foundry-${slugify(foundryId, MODULE_ID_BODY_LENGTH) || 'module'}`;
}

/**
 * Приводит путь файла к безопасному виду внутри `assets/`.
 *
 * @param path - путь в модуле Foundry
 * @returns путь латиницей
 */
export function toAssetPath(path: string): string {
  const extension = /\.[a-z0-9]+$/i.exec(path)?.[0].toLowerCase() ?? '';

  const segments = path
    .slice(0, path.length - extension.length)
    .split('/')
    .map((segment) => slugify(segment) || 'file');

  return `assets/${segments.join('/')}${extension}`;
}

/**
 * Выдаёт файлу свободный путь: после приведения к латинице разные имена могут
 * совпасть.
 *
 * @param path - путь в модуле Foundry
 * @param taken - занятые пути; пополняется
 * @returns путь внутри `assets/`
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

/**
 * Собирает архив модуля.
 *
 * @param manifest - модуль Foundry
 * @param collected - записи
 * @param assets - картинки: путь в архиве → содержимое
 * @returns архив или undefined, если записей нет
 */
export function buildPack(
  manifest: FoundryManifest,
  collected: CollectedEntries,
  assets: ReadonlyMap<string, Uint8Array>,
): BuiltPack | undefined {
  const present = SECTIONS.filter(
    (section) => (collected.sections.get(section.id)?.length ?? 0) > 0,
  );

  if (present.length === 0) {
    return undefined;
  }

  const moduleId = buildModuleId(manifest.id);
  const sourceKey = buildSourceKey(manifest.id);
  const encoder = new TextEncoder();
  const files: Zippable = {};
  const counts = new Map<string, number>();

  /**
   * Кладёт JSON в архив.
   *
   * @param path - путь
   * @param value - данные
   */
  function addJson(path: string, value: unknown): void {
    files[path] = encoder.encode(`${JSON.stringify(value, null, 2)}\n`);
  }

  addJson('module.json', {
    id: moduleId,
    name: manifest.title,
    version: manifest.version,
    description: `Компендиум из модуля Foundry VTT «${manifest.title}». Собран модулем «Импорт из Foundry VTT».`,
    icon: 'tabler:book',
    author: manifest.authors || 'Неизвестный автор',
    language: 'ru',
    compatibleSystems: [TARGET_SYSTEM],
  });

  addJson('compendium/manifest.json', {
    id: moduleId,
    name: manifest.title,
    readOnly: true,
    sections: present.map((section) => section.id),
    sources: [
      {
        key: sourceKey,
        name: manifest.title,
        nameEn: manifest.title,
        abbreviation: manifest.id.slice(0, 12).toUpperCase(),
      },
    ],
  });

  for (const section of present) {
    const entries = collected.sections.get(section.id) ?? [];
    const takenIds = new Set<string>();
    const folder = `compendium/${section.id}`;

    addJson(`${folder}/section.json`, { id: section.id, ...section.manifest });

    for (const entry of entries) {
      const slug = slugify(entry.nameEn ?? entry.name) || 'entry';
      const id = claimUnique(`${slug}-${sourceKey}`, takenIds);

      addJson(`${folder}/${id}.json`, { ...entry, id });
    }

    counts.set(String(section.manifest.name), entries.length);
  }

  for (const [path, data] of assets) {
    // Картинки уже сжаты: повторное сжатие только тратит время
    files[path] = [data, { level: 0 }];
  }

  return {
    fileName: `${moduleId}-${slugify(manifest.version) || '1'}.zip`,
    data: zipSync(files, { level: 6 }),
    counts,
  };
}

/**
 * Собирает ключ источника записей.
 *
 * @param foundryId - ключ модуля Foundry
 * @returns ключ латиницей
 */
export function buildSourceKey(foundryId: string): string {
  return slugify(foundryId, MODULE_ID_BODY_LENGTH) || 'foundry';
}
