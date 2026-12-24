import { describe, expect, it } from 'vitest';

import { resolveModuleFile } from './assetPath';
import { parseManifest } from './manifest';
import { assembleDocuments, readNedb, unpackAdventures } from './packs';
import { htmlToMarkdown, listHtmlImages } from './text';

describe('parseManifest', () => {
  it('читает старый и новый манифест', () => {
    const legacy = parseManifest(
      JSON.stringify({
        name: 'old', title: 'Старый', author: 'Автор', system: 'dnd5e',
        packs: [{ name: 'mobs', path: './packs/mobs.db', entity: 'Actor' }],
      }),
      'module.json',
    );

    expect(legacy.id).toBe('old');
    expect(legacy.packs[0]).toMatchObject({
      path: 'packs/mobs.db', type: 'Actor', system: 'dnd5e',
    });

    const modern = parseManifest(
      JSON.stringify({
        id: 'new', title: 'Новый', authors: [{ name: 'А' }, { name: 'Б' }],
        relationships: { systems: [{ id: 'pf2e' }] },
        packs: [{ name: 'maps', path: 'packs/maps', type: 'Scene' }],
        esmodules: ['main.js'],
      }),
      'module.json',
    );

    expect(modern).toMatchObject({ authors: 'А, Б', scriptCount: 1 });
    expect(modern.packs[0]?.system).toBe('pf2e');
  });

  it('отказывает модулю VTTG и мусору', () => {
    expect(() =>
      parseManifest('{"id":"x","apiVersion":2,"client":{}}', 'module.json'),
    ).toThrow('модуль VTTG');

    expect(() => parseManifest('{', 'module.json')).toThrow('повреждён');
  });
});

describe('паки', () => {
  it('в NeDB поздняя строка заменяет раннюю, битая пропускается', () => {
    const documents = readNedb(
      [
        '{"_id":"a","name":"1"}', '{сломано', '{"_id":"b","name":"2"}',
        '{"_id":"a","name":"3"}', '{"_id":"b","$$deleted":true}', '',
      ].join('\n'),
      'Item',
    );

    expect(documents.map((entry) => entry.data.name)).toEqual(['3']);
  });

  it('подставляет одиночный вложенный документ (delta фишки)', () => {
    const [scene] = assembleDocuments(
      new Map([
        ['!scenes!s', '{"_id":"s","tokens":["t"]}'],
        ['!scenes.tokens!s.t', '{"_id":"t","delta":"t"}'],
        ['!scenes.tokens.delta!s.t.t', '{"_id":"t","system":{"a":1}}'],
      ]),
    );

    expect(scene?.data.tokens).toEqual([
      { _id: 't', delta: { _id: 't', system: { a: 1 } } },
    ]);
  });

  it('собирает вложенные документы LevelDB и приключения', () => {
    const documents = assembleDocuments(
      new Map([
        ['!folders!f', '{"_id":"f"}'],
        ['!journal!j', '{"_id":"j","pages":["p2","p1","нет"],"tags":["x"]}'],
        ['!journal.pages!j.p1', '{"_id":"p1","name":"Первая"}'],
        ['!journal.pages!j.p2', '{"_id":"p2","name":"Вторая"}'],
        ['!journal.pages!j.p9', '{"_id":"p9","name":"Сирота"}'],
      ]),
    );

    expect(documents).toHaveLength(1);
    expect(documents[0]?.data.tags).toEqual(['x']);

    expect(documents[0]?.data.pages).toEqual([
      { _id: 'p2', name: 'Вторая' },
      { _id: 'p1', name: 'Первая' },
    ]);

    expect(
      unpackAdventures([
        {
          kind: 'Adventure',
          data: { scenes: [{ name: 'С' }], journal: [{ name: 'Ж' }] },
        },
      ]).map((entry) => entry.kind),
    ).toEqual(['Scene', 'JournalEntry']);
  });
});

describe('resolveModuleFile с маской', () => {
  it('берёт первую картинку случайной фишки', () => {
    expect(
      resolveModuleFile(
        'modules/m/tokens/orc%20*.webp',
        { id: 'm', packageKind: 'modules' },
        new Set(['tokens/orc 2.webp', 'tokens/orc 1.webp', 'tokens/orc 0/x.webp']),
      ),
    ).toBe('tokens/orc 1.webp');
  });
});

describe('resolveModuleFile', () => {
  const manifest = { id: 'mod', packageKind: 'modules' as const };
  const paths = new Set(['maps/my map.webp', 'a%.png']);

  it('находит закодированные пути и не выдумывает чужие', () => {
    const resolve = (reference: string): string | undefined =>
      resolveModuleFile(reference, manifest, paths);

    expect(resolve('modules/mod/maps/my%20map.webp?1')).toBe('maps/my map.webp');
    expect(resolve('/modules/mod/a%.png')).toBe('a%.png');
    expect(resolve('icons/svg/book.svg')).toBeUndefined();
    expect(resolve('modules/other/maps/my map.webp')).toBeUndefined();
    expect(resolve('modules/mod/../mod/a%.png')).toBeUndefined();
  });
});

describe('htmlToMarkdown', () => {
  it('переводит разметку', () => {
    expect(
      htmlToMarkdown(
        '<h2>Зал</h2><p>Тут <strong>темно</strong> и <em>сыро</em>.</p><ul><li>раз</li><li>два<ul><li>внутри</li></ul></li></ul>',
      ),
    ).toBe('## Зал\n\nТут **темно** и *сыро*.\n\n- раз\n- два\n  - внутри');
  });

  it('переводит таблицу', () => {
    expect(
      htmlToMarkdown(
        '<table><thead><tr><th>к6</th><th>Итог</th></tr></thead><tbody><tr><td>1</td><td>а|б</td></tr></tbody></table>',
      ),
    ).toBe('| к6 | Итог |\n| --- | --- |\n| 1 | а\\|б |');
  });

  it('снимает вставки Foundry', () => {
    const text = htmlToMarkdown(
      '<p>@UUID[Compendium.a.b.c]{Гоблин} бьёт на [[/r 1d6+2 # урон]]{1к6+2}, &amp;Reference[prone]{лежит}</p>',
    );

    expect(text).toBe('Гоблин бьёт на 1к6+2, лежит');
  });

  it('не пропускает код и то, что сервер VTTG отвергнет', () => {
    const text = htmlToMarkdown(
      '<p onclick="x()">a</p><script>alert(1)</script><p>&lt;script&gt; javascript: onload=</p><a href="javascript:x()">b</a>',
    );

    expect(text).not.toMatch(
      /<script|<iframe|\bon[a-z]+\s*=|javascript\s*:/i,
    );
  });

  it('оставляет только найденные картинки', () => {
    const html = '<img src="modules/m/a.png" alt="А"><img src="icons/b.svg">';

    expect(listHtmlImages(html)).toEqual(['modules/m/a.png', 'icons/b.svg']);

    expect(
      htmlToMarkdown(html, (source) =>
        source.endsWith('.png') ? '/world/a.webp' : undefined,
      ),
    ).toBe('![А](/world/a.webp)');
  });
});
