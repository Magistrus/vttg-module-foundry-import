/**
 * Прогон на настоящих паках системы dnd5e из установленного Foundry.
 *
 * В репозитории этих данных нет и быть не должно; на машине без Foundry тест
 * пропускается. Путь можно задать переменной `FOUNDRY_DND5E`.
 */
import type { FoundryDocument } from '@/foundry/packs';
import type { JsonRecord } from '@/util/json';

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { describe, expect, it } from 'vitest';

import { readNedb } from '@/foundry/packs';
import { collectEntries, looksLikeDnd5e } from '@/output/collectEntries';
import { pickList, pickString } from '@/util/json';

const FOLDER = join(
  process.env.FOUNDRY_DND5E
    ?? join(process.env.LOCALAPPDATA ?? '', 'FoundryVTT/Data/systems/dnd5e'),
  'packs',
);

const files = existsSync(FOLDER)
  ? readdirSync(FOLDER).filter((name) => name.endsWith('.db'))
  : [];

/** Читает документы одного вида изо всех паков. */
function readAll(kind: 'Actor' | 'Item'): FoundryDocument[] {
  return files.flatMap((name) =>
    readNedb(readFileSync(join(FOLDER, name), 'utf8'), kind).filter(
      ({ data }: { data: JsonRecord }) =>
        kind === 'Actor'
          ? pickString(data, 'type') === 'npc'
          : ['weapon', 'equipment', 'consumable', 'tool', 'loot', 'spell',
              'feat', 'backpack'].includes(pickString(data, 'type')),
    ),
  );
}

describe.skipIf(files.length === 0)('настоящие паки dnd5e', () => {
  const context = { sourceKey: 'srd', resolveImage: () => undefined };

  it.each(['Actor', 'Item'] as const)('%s: переводятся все', (kind) => {
    const documents = readAll(kind);
    const result = collectEntries(documents, context);
    const entries = [...result.sections.values()].flat();

    expect(documents.length).toBeGreaterThan(100);
    expect(documents.filter((entry) => !looksLikeDnd5e(entry))).toHaveLength(0);
    expect(result.failures).toEqual([]);
    expect(entries).toHaveLength(documents.length);

    const text = JSON.stringify(entries);

    expect(text).not.toContain('NaN');
    expect(text).not.toContain('undefined');
    expect(text).not.toMatch(/"formula":"[^"]*(?:\dd\d|@(?!mod\.|heal|prof|level))/);

    console.log(
      kind, documents.length,
      Object.fromEntries(
        [...result.sections].map(([key, list]) => [key, list.length]),
      ),
      'неполный урон:', result.incompleteDamage,
    );
  });

  // Описания SRD — независимая сверка расчёта. Полного совпадения не бывает: в
  // самих паках есть опечатки (у паука не указана характеристика укуса), и
  // Foundry на них бросает то же число, что и мы.
  it.each([
    { label: 'бонус атаки', pattern: /([+-]\s?\d+)\s*to hit/i, path: 'attackBonus' },
    { label: 'сложность', pattern: /DC\s?(\d+)/i, path: 'saveDC' },
    {
      label: 'урон',
      pattern: /Hit:\s*\d+\s*\((\d+d\d+(?:\s*[+-]\s*\d+)?)\)/i,
      path: 'damageParts.0.formula',
    },
  ])('$label совпадает с текстом описания', ({ label, pattern, path }) => {
    const { sections } = collectEntries(readAll('Actor'), context);
    let checked = 0;
    const mismatches: string[] = [];

    for (const creature of sections.get('creatures') ?? []) {
      for (const list of ['actions', 'traits', 'legendary.actions']) {
        for (const action of pickList(creature, `system.${list}`)) {
          const text = pickList(action, 'description')
            .join(' ')
            .replace(/[*_]/g, '');

          const stated = pattern
            .exec(text)?.[1]
            ?.replace(/[\s+]/g, '')
            .replace(/d/i, 'к');

          const computed = path.startsWith('damageParts')
            ? pickString(pickList(action, 'damageParts')[0], 'formula')
            : pickString(action, path);

          if (!stated || !computed) {
            continue;
          }

          checked++;

          if (stated !== computed.replaceAll('+', '')) {
            mismatches.push(
              `${creature.name} / ${pickString(action, 'name')}: ${stated} ≠ ${computed}`,
            );
          }
        }
      }
    }

    console.log(label, checked, 'расхождений', mismatches.length, mismatches.slice(0, 40));
    expect(checked).toBeGreaterThan(100);
    expect(mismatches.length / checked).toBeLessThan(0.08);
  });
});
