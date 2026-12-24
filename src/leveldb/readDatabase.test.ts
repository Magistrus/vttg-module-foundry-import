// @vitest-environment node
import type { DatabaseFile } from './readDatabase';

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ClassicLevel } from 'classic-level';
import { afterEach, describe, expect, it } from 'vitest';

import { isDatabaseFile, readDatabase } from './readDatabase';

const folders: string[] = [];

/** Создаёт настоящую базу LevelDB, наполняет её и читает файлы с диска. */
async function build(
  fill: (database: ClassicLevel) => Promise<void>,
  options: { compression?: boolean; writeBufferSize?: number } = {},
): Promise<{ files: DatabaseFile[]; expected: Map<string, string> }> {
  const folder = await mkdtemp(join(tmpdir(), 'foundry-import-'));
  folders.push(folder);

  const database = new ClassicLevel(folder, options);
  await fill(database);

  const expected = new Map(await database.iterator().all());
  await database.close();

  const names = (await readdir(folder)).filter(isDatabaseFile);

  const files = await Promise.all(
    names.map(async (name) => ({
      name,
      data: new Uint8Array(await readFile(join(folder, name))),
    })),
  );

  return { files, expected };
}

/** Псевдослучайный текст: сжимаемый и несжимаемый вперемешку. */
function makeText(seed: number, length: number): string {
  let state = seed + 1;
  let text = '';

  while (text.length < length) {
    state = (state * 48271) % 2147483647;
    text += state % 3 === 0 ? 'повтор повтор ' : state.toString(36);
  }

  return text;
}

/** Сравнивает карты без учёта порядка. */
function sorted(entries: ReadonlyMap<string, string>): Array<[string, string]> {
  return [...entries].sort(([left], [right]) => (left < right ? -1 : 1));
}

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

describe('readDatabase на настоящих базах LevelDB', () => {
  it('читает маленькую базу, где всё ещё в журнале', async () => {
    const { files, expected } = await build(async (database) => {
      await database.put('!actors!a', '{"name":"Гоблин"}');
      await database.put('!actors!b', '{"name":"Орк"}');
      await database.del('!actors!b');
      await database.put('!actors!a', '{"name":"Гоблин-вожак"}');
    });

    expect(sorted(readDatabase(files))).toEqual(sorted(expected));
    expect(expected.size).toBe(1);
  });

  it.each([true, false])(
    'читает таблицы после сжатия (snappy: %s)',
    async (compression) => {
      const { files, expected } = await build(
        async (database) => {
          for (let round = 0; round < 3; round++) {
            await database.batch(
              Array.from({ length: 400 }, (_, index) => ({
                type: 'put' as const,
                key: `!items!${index}`,
                value: makeText(index * (round + 1), 200 + (index % 50) * 40),
              })),
            );
          }

          await database.batch(
            Array.from({ length: 100 }, (_, index) => ({
              type: 'del' as const,
              key: `!items!${index * 3}`,
            })),
          );

          await database.compactRange('!', '~');
          await database.put('!items!1', 'после сжатия');
        },
        { compression, writeBufferSize: 128 * 1024 },
      );

      expect(files.some((file) => /\.(?:ldb|sst)$/.test(file.name))).toBe(true);
      expect(sorted(readDatabase(files))).toEqual(sorted(expected));
    },
  );

  it('читает значение длиннее блока журнала (32 КБ)', async () => {
    const { files, expected } = await build(async (database) => {
      await database.put('!journal!big', makeText(7, 200_000));
      await database.put('!journal!small', 'коротко');
    });

    expect(sorted(readDatabase(files))).toEqual(sorted(expected));
  });
});
