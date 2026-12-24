import type { ImportSettings } from './runImport';

import { strFromU8, unzipSync, zipSync, strToU8 } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { openZip } from '@/archive/moduleFiles';
import { fakeFiles, fakeHost } from '@/testing/fakes';
import { loadModule } from './loadModule';
import { runImport } from './runImport';

const FILES = {
  'module.json': {
    id: 'crypt', title: 'Склеп', version: '1.2.0',
    packs: [
      { name: 'scenes', path: 'packs/scenes.db', type: 'Scene' },
      { name: 'journal', path: 'packs/journal.db', type: 'JournalEntry' },
      { name: 'tables', path: 'packs/tables.db', type: 'RollTable' },
      { name: 'mobs', path: 'packs/mobs.db', type: 'Actor', system: 'dnd5e' },
      { name: 'pf', path: 'packs/pf.db', type: 'Actor', system: 'pf2e' },
      { name: 'macros', path: 'packs/macros.db', type: 'Macro' },
      { name: 'lost', path: 'packs/lost.db', type: 'Item' },
    ],
  },
  'packs/scenes.db': {
    _id: 's', name: 'Вход', width: 1000, height: 1000, padding: 0,
    background: { src: 'modules/crypt/Карты/вход.webp' },
    grid: { type: 1, size: 100, distance: 5, units: 'ft' },
    walls: [{ c: [0, 0, 100, 0], move: 20, sight: 20, light: 20 }],
    lights: [],
    tokens: [
      { actorId: 'm', name: 'Страж', x: 100, y: 200, disposition: -1, hidden: true, rotation: -90, delta: { system: { attributes: { hp: { max: 20 } } } } },
      { actorId: 'чужой', name: 'Skeleton', x: 0, y: 0, width: 2, height: 2 },
      { actorId: 'm', name: 'Skeleton', actorLink: true, x: 300, y: 300 },
      { actorId: 'pc', name: 'Герой игрока', x: 0, y: 0 },
    ],
    notes: [
      { entryId: 'j', pageId: 'p1', x: 150, y: 150 }, { entryId: 'j', x: 150, y: 150 },
      { entryId: 'нет', x: 0, y: 0 },
    ],
  },
  'packs/journal.db': {
    _id: 'j', name: 'Комната 1',
    pages: [
      {
        _id: 'p0', name: 'Обложка', type: 'text', sort: 0,
        text: { content: '' },
      },
      {
        _id: 'p1', name: 'Текст', type: 'text', sort: 1,
        text: {
          content: '<p>Алтарь</p><img src="modules/crypt/art/altar.png"><img src="icons/svg/x.svg">',
        },
      },
    ],
  },
  'packs/tables.db': { _id: 't', name: 'Клад', formula: '1d4', results: [] },
  'packs/mobs.db': {
    _id: 'm', name: 'Skeleton', type: 'npc', img: 'modules/crypt/art/altar.png',
    system: {
      abilities: { str: { value: 10 } }, attributes: { hp: { max: 13 } },
      details: { cr: 0.25 },
    },
    items: [],
  },
  'packs/pf.db': { _id: 'p', name: 'Goblin', type: 'npc', system: {} },
  'packs/macros.db': { _id: 'x', name: 'Макрос', command: 'alert(1)' },
  'Карты/вход.webp': 'webp',
  'art/altar.png': 'png',
};

const ALL: ImportSettings = {
  packIndexes: new Set([0, 1, 2, 3, 4, 5, 6]),
  scenes: true,
  tokens: true,
  journals: true,
  webImages: false,
  compendium: true,
};

const measure = async (): Promise<{ width: number; height: number }> => ({
  width: 500,
  height: 500,
});

describe('runImport', () => {
  it('переносит модуль целиком', async () => {
    const { api, calls } = fakeHost();
    const loaded = await loadModule(fakeFiles(FILES));

    expect(loaded.packs.at(-1)?.error).toContain('нет в модуле');

    const report = await runImport(api, loaded, ALL, () => {}, measure);

    expect(calls.scenes[0]).toMatchObject({
      name: 'Вход', width: 500, height: 500, visibility: 'hidden',
      backgroundImage: 'foundry/crypt/karty/vhod.webp',
    });

    expect(calls.walls[0]?.points).toEqual([0, 0, 50, 0]);

    // Центр 75, полклетки 25; второй маркер в той же точке сдвинут
    expect(calls.pins.map((pin) => [pin.noteId, pin.pageId, pin.x, pin.y])).toEqual([
      ['note-1', 'note-1-page-1', 50, 50],
      ['note-1', undefined, 62, 50],
    ]);

    expect(calls.notes).toMatchObject([
      { title: 'Комната 1', isHidden: true },
      { title: 'Таблицы бросков', isHidden: true },
    ]);

    expect(calls.notes[0]?.pages[0]?.content).toBe(
      'Алтарь\n\n![](/world/foundry/crypt/art/altar.png)',
    );

    expect(report).toMatchObject({
      sceneCount: 1, wallCount: 1, pinCount: 2, noteCount: 2, fileCount: 2,
    });

    expect([...report.unsupported]).toEqual([
      ['существа других игровых систем', 1],
      ['макросы', 1],
    ]);

    expect(report.warnings.join('\n')).toContain('маркеров не поставлено — 1');
  });

  it('качает картинки журналов по ссылкам, только если разрешили', async () => {
    const files = {
      ...FILES,
      'packs/journal.db': {
        _id: 'j', name: 'Арт',
        pages: [
          { _id: 'a', name: 'Дракон', type: 'image', src: 'https://example.com/art//Red%20Dragon.webp' },
          { _id: 'b', name: 'Орк', type: 'image', src: 'https://example.com/orc.png' },
        ],
      },
    };

    const loaded = await loadModule(fakeFiles(files));

    /** Отдаёт дракона и теряет орка. */
    const loadWebImage = vi.fn(async (address: URL) => {
      if (address.pathname.includes('orc')) {
        throw new Error('сайт ответил 404');
      }

      return { data: new Uint8Array([1]), extension: 'webp' };
    });

    const silent = fakeHost();

    await runImport(silent.api, loaded, ALL, () => {}, measure, loadWebImage);
    expect(loadWebImage).not.toHaveBeenCalled();

    const { api, calls } = fakeHost();

    const report = await runImport(
      api, loaded, { ...ALL, webImages: true }, () => {}, measure, loadWebImage,
    );

    expect(calls.notes[0]?.pages).toMatchObject([
      { title: 'Дракон', images: ['/world/foundry/crypt/web/example-com/art/red-dragon.webp'] },
      { title: 'Орк', content: '[Открыть картинку](<https://example.com/orc.png>)' },
    ]);

    expect(report.warnings.join('\n')).toContain('Не скачалось картинок: 1.');
    expect(report.warnings.join('\n')).not.toContain('Картинок из интернета');
  });

  it('складывает этажи модуля Levels из тайлов', async () => {
    const { api, calls } = fakeHost();

    const loaded = await loadModule(
      fakeFiles({
        ...FILES,
        'packs/scenes.db': {
          _id: 's', name: 'Дом', width: 1000, height: 1000, padding: 0,
          background: { src: 'modules/crypt/Карты/вход.webp' },
          flags: { levels: { sceneLevels: [[0, 9, ''], [10, 19, 'Чердак']] } },
          tiles: [
            { texture: { src: 'modules/crypt/art/altar.png' }, x: 0, y: 0, width: 500, height: 500, elevation: 0 },
            { texture: { src: 'modules/crypt/art/altar.png' }, x: 0, y: 0, width: 500, height: 500, elevation: 10 },
            { texture: { src: 'modules/crypt/net.png' }, x: 0, y: 0, width: 500, height: 500, elevation: 10 },
            { texture: { src: 'modules/crypt/art/altar.png' }, x: 0, y: 0, width: 200, height: 200, elevation: 20 },
          ],
          drawings: [
            { x: 0, y: 0, shape: { type: 'r', width: 100, height: 100 }, flags: { levels: { drawingMode: 2, rangeTop: 9 } } },
          ],
        },
      }),
    );

    const contour = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }];
    const painted: string[][] = [];

    const report = await runImport(
      api, loaded, ALL, () => {}, measure, undefined,
      {
        measure: async () => ({ width: 2000, height: 2000 }),
        paint: async (_size, layers) => {
          painted.push(layers.map((layer) => `${layer.reference.split('/').at(-1)} ${layer.width}`));

          return { data: new Uint8Array([1]), contours: [contour] };
        },
      },
    );

    expect(painted).toEqual([['вход.webp 2000', 'altar.png 1000'], ['altar.png 1000'], ['altar.png 400']]);

    expect(calls.scenes[0]).toMatchObject({
      width: 2000, backgroundImage: expect.stringContaining('foundry/crypt/floors/dom'),
    });

    // Первый этаж — вся сцена, контур нужен только верхнему
    expect(calls.structures).toMatchObject([
      { kind: 'floor-contour', floorId: 'floor-1', points: contour },
      { kind: 'floor-contour', floorId: 'floor-2', points: contour },
      { kind: 'climb', floorId: 'base', toFloorId: 'floor-1', hidesLowerFloor: true },
    ]);

    expect(calls.floors).toContainEqual({ id: 'floor-2', roofDisplay: 'auto' });
    expect(report).toMatchObject({ floorCount: 2, passageCount: 1 });
  });

  it('переносит уровни сцены этажами', async () => {
    const { api, calls } = fakeHost();

    const loaded = await loadModule(
      fakeFiles({
        ...FILES,
        'packs/scenes.db': {
          _id: 's', name: 'Башня', width: 500, height: 500, padding: 0,
          levels: [
            { _id: 'a', name: 'Низ', elevation: { bottom: 0, top: 10 }, background: { src: 'modules/crypt/Карты/вход.webp' } },
            { _id: 'b', name: 'Середина', elevation: { bottom: 10, top: 20 } },
            { _id: 'c', name: 'Верх', elevation: { bottom: 20, top: 30 }, background: { src: 'modules/crypt/art/altar.png' } },
          ],
          walls: [
            { c: [0, 0, 9, 0], levels: ['a', 'b'] },
            { c: [0, 0, 9, 0], levels: ['a', 'c'] },
          ],
          tokens: [{ actorId: 'm', name: 'Страж', x: 0, y: 0, level: 'c' }],
        },
      }),
    );

    const report = await runImport(api, loaded, ALL, () => {}, measure);

    expect(calls.floors).toMatchObject([
      { id: 'base', name: 'Низ', wallHeight: 10 },
      { id: 'floor-1', name: 'Середина', bottom: 10 },
      { id: 'floor-2', bottom: 20, backgroundImage: 'foundry/crypt/art/altar.png' },
    ]);

    expect(calls.walls.map((wall) => [wall.floorId, wall.floorSpan?.toFloorId])).toEqual([
      ['base', 'floor-1'],
      ['base', undefined],
      ['floor-2', undefined],
    ]);

    expect(calls.tokens).toMatchObject([{ floorId: 'floor-2' }]);
    expect(report.wallCount).toBe(3);
  });

  it('расставляет фишки существами модуля', async () => {
    const { api, calls } = fakeHost();
    const loaded = await loadModule(fakeFiles(FILES));

    // Компендиум и пак существ не выбраны — фишкам это не мешает
    const report = await runImport(
      api, loaded,
      { ...ALL, packIndexes: new Set([0]), compendium: false },
      () => {}, measure,
    );

    expect(calls.creatures).toHaveLength(1);

    expect(calls.creatures[0]).toMatchObject({
      name: 'Skeleton', isReadOnly: false,
      token: { imageUrl: '/world/foundry/crypt/art/altar.png', scale: 1 },
    });

    expect(calls.creatures[0]).not.toHaveProperty('id');
    expect(calls.creatures[0]).not.toHaveProperty('entityType');

    // Фон ужат вдвое: клетка 50, координаты — центр
    expect(calls.tokens).toEqual([
      {
        creatureId: 'creature-1', x: 75, y: 125, hidden: true, rotation: 270,
        disposition: 'hostile', resourceOverride: 20,
      },
      { creatureId: 'creature-1', x: 50, y: 50, hidden: false, rotation: 0 },
      { actorId: 'creature-1', x: 175, y: 175, hidden: false, rotation: 0 },
    ]);

    expect(calls.opened).toEqual(['scene-1', 'start']);
    expect(report).toMatchObject({ tokenCount: 3, creatureCount: 1 });
    expect(report.warnings.join('\n')).toContain('Герой игрока');
  });

  it('в мире другой системы фишек не ставит', async () => {
    const { api, calls } = fakeHost();
    api.system.getActiveSystemId = () => 'pf2e';

    const loaded = await loadModule(fakeFiles(FILES));
    const report = await runImport(api, loaded, ALL, () => {}, measure);

    expect(calls.creatures).toHaveLength(0);
    expect(calls.opened).toHaveLength(0);
    expect(report.sceneCount).toBe(1);
    expect(report.warnings.join('\n')).toContain('Фишки не расставлены');
  });

  it('сбой создания существа не роняет перенос', async () => {
    const { api } = fakeHost();

    api.creatures.create = async () => {
      throw new Error('нет ответа');
    };

    const loaded = await loadModule(fakeFiles(FILES));
    const report = await runImport(api, loaded, ALL, () => {}, measure);

    expect(report).toMatchObject({ tokenCount: 0, creatureCount: 0 });
    expect(report.warnings.join('\n')).toContain('нет ответа');
    expect(report.pack).toBeDefined();
  });

  it('собирает устанавливаемый модуль компендиума', async () => {
    const { api } = fakeHost();
    const loaded = await loadModule(fakeFiles(FILES));
    const report = await runImport(api, loaded, ALL, () => {}, measure);
    const files = unzipSync(report.pack?.data ?? new Uint8Array());

    /** Читает JSON из архива. */
    const readJson = (path: string): unknown =>
      JSON.parse(strFromU8(files[path] ?? new Uint8Array()));

    expect(Object.keys(files).sort()).toEqual([
      'assets/art/altar.png',
      'compendium/creatures/section.json',
      'compendium/creatures/skeleton-crypt.json',
      'compendium/manifest.json',
      'module.json',
    ]);

    expect(readJson('module.json')).toMatchObject({
      id: 'foundry-crypt', compatibleSystems: ['dnd5e-2024'],
    });

    expect(readJson('compendium/manifest.json')).toMatchObject({
      sections: ['creatures'], sources: [{ key: 'crypt' }],
    });

    expect(readJson('compendium/creatures/skeleton-crypt.json')).toMatchObject({
      id: 'skeleton-crypt', type: 'creature', sourceKey: 'crypt',
      token: { imageUrl: '/module-assets/foundry-crypt/assets/art/altar.png' },
    });
  });

  it('переносит только выбранное', async () => {
    const { api, calls } = fakeHost();
    const loaded = await loadModule(fakeFiles(FILES));

    const report = await runImport(
      api, loaded,
      { ...ALL, packIndexes: new Set([0]), journals: false, compendium: false },
      () => {}, measure,
    );

    expect(calls.notes).toHaveLength(0);
    expect(report.pack).toBeUndefined();
    expect(report.sceneCount).toBe(1);
  });

  it('сбой одной сцены не мешает остальному', async () => {
    const { api, calls } = fakeHost();

    api.scene.createScene = async () => {
      throw new Error('сервер занят');
    };

    const loaded = await loadModule(fakeFiles(FILES));
    const report = await runImport(api, loaded, ALL, () => {}, measure);

    expect(report.warnings).toContain('Сцена «Вход»: сервер занят');
    expect(calls.notes).toHaveLength(2);
    expect(report.pack).toBeDefined();
  });

  it('отказывает игроку', async () => {
    const loaded = await loadModule(fakeFiles(FILES));

    await expect(
      runImport(fakeHost(false).api, loaded, ALL, () => {}, measure),
    ).rejects.toThrow('только мастеру');
  });
});

describe('openZip', () => {
  it('находит модуль во вложенной папке', async () => {
    const files = openZip(
      zipSync({
        'crypt-main/module.json': strToU8('{"id":"crypt"}'),
        'crypt-main/packs/a.db': strToU8('x'),
      }),
    );

    expect(files.paths).toEqual(['module.json', 'packs/a.db']);
    expect((await loadModule(files)).manifest.id).toBe('crypt');
  });

  it('объясняет, что архив не тот', () => {
    expect(() => openZip(strToU8('не архив'))).toThrow('zip');
    expect(() => openZip(zipSync({ 'a.txt': strToU8('a') }))).toThrow(
      'module.json',
    );
  });
});
