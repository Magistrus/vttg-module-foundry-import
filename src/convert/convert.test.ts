import { describe, expect, it } from 'vitest';

import { convertJournal, convertRollTable } from './journal';
import { convertScene, readScene } from './scene';
import { traceContours } from './traceContours';

describe('convertScene', () => {
  const modern = {
    name: 'Пещера',
    width: 1000,
    height: 800,
    padding: 0.25,
    background: { src: 'modules/m/cave.webp' },
    grid: { type: 1, size: 100, distance: 5, units: 'ft' },
    walls: [
      { c: [300, 200, 1300, 200], move: 20, sight: 20, light: 20, door: 0 },
      { c: [300, 300, 400, 300], move: 20, sight: 20, door: 1, ds: 2 },
      { c: [300, 300, 300, 300], move: 20, sight: 20 },
    ],
    lights: [
      {
        x: 400, y: 300, rotation: 0,
        config: { bright: 10, dim: 20, angle: 90, color: '#ffaa00' },
      },
    ],
    notes: [{ entryId: 'j1', x: 500, y: 400 }],
  };

  it('снимает поля сцены Foundry с координат', () => {
    const result = convertScene(readScene(modern), { width: 1000, height: 800 });

    // Поле 25 %: 250 и 200, округлённые вверх до клетки, — 300 и 200
    expect(result.walls[0]?.wall.points).toEqual([0, 0, 1000, 0]);
    expect(result.lights[0]?.light).toMatchObject({ x: 100, y: 100, angle: 90 });
    expect(result.pins).toEqual([{ entryId: 'j1', pageId: '', x: 200, y: 200, levelId: '' }]);
    expect(result.grid).toMatchObject({ cellSize: 100, scale: 5, units: 'ft' });
  });

  it('пересчитывает геометрию под сжатый фон', () => {
    const result = convertScene(readScene(modern), { width: 500, height: 400 });

    expect(result.walls[0]?.wall.points).toEqual([0, 0, 500, 0]);
    expect(result.grid.cellSize).toBe(50);
    expect(result.lights[0]?.light.brightRadius).toBe(100);
  });

  it('переносит запертые двери и отбрасывает стены нулевой длины', () => {
    const { walls } = convertScene(readScene(modern), {
      width: 1000,
      height: 800,
    });

    expect(walls).toHaveLength(2);

    expect(walls[1]?.wall).toMatchObject({
      type: 'door', doorState: 'closed', isLocked: true,
    });
  });

  it('понимает сцену версии 9', () => {
    const result = convertScene(
      readScene({
        name: 'Старая', width: 700, height: 700, padding: 0, img: 'x.png',
        grid: 70, gridType: 0, gridDistance: 5, gridUnits: 'ft',
        walls: [{ c: [0, 0, 70, 0], move: 1, sense: 1, door: 0 }],
        lights: [{ x: 70, y: 70, dim: 20, bright: 10, tintColor: '#ff0000' }],
      }),
      { width: 700, height: 700 },
    );

    expect(result.grid).toMatchObject({ shape: 'none', cellSize: 70 });

    expect(result.walls[0]?.wall).toMatchObject({
      movement: 'normal', vision: 'normal',
    });

    expect(result.lights[0]?.light).toMatchObject({
      brightRadius: 140, dimRadius: 280,
    });
  });

  it('раскладывает уровни версии 14 по этажам', () => {
    const scene = readScene({
      name: 'Замок', width: 400, height: 400, padding: 0,
      levels: [
        { _id: 'up', name: 'Верх', elevation: { bottom: 20, top: 40 }, background: { src: 'up.webp' } },
        { _id: 'cellar', name: 'Подвал', elevation: { bottom: -20, top: 0 }, background: { src: 'cellar.webp' } },
        { _id: 'yard', name: 'Двор', elevation: { bottom: 0, top: 20 }, background: { src: 'yard.webp' } },
      ],
      walls: [
        { c: [0, 0, 9, 0], levels: ['up', 'yard'] },
        { c: [0, 0, 9, 0], levels: [] },
      ],
      lights: [{ x: 1, y: 1, config: { dim: 5 }, levels: ['cellar'] }],
      tokens: [{ x: 0, y: 0, elevation: 25 }, { x: 0, y: 0, level: 'cellar' }],
    });

    const result = convertScene(scene, { width: 400, height: 400 });

    // Фон сцены — двор: базовый этаж VTTG всегда на отметке 0
    expect(scene.background).toBe('yard.webp');

    expect(scene.levels).toMatchObject([
      { id: 'cellar', bottom: -20, wallHeight: 20, isBase: false },
      { id: 'yard', bottom: 0, isBase: true },
      { id: 'up', bottom: 20, isBase: false },
    ]);

    expect(result.walls.map((wall) => wall.levelIds)).toEqual([
      ['yard', 'up'],
      ['cellar', 'yard', 'up'],
    ]);

    expect(result.lights[0]?.levelId).toBe('cellar');
    expect(result.tokens.map((token) => token.levelId)).toEqual(['up', 'cellar']);
  });

  it('берёт картой нижний крупный тайл, если фона нет', () => {
    const scene = readScene({
      name: 'Дворец', width: 1000, height: 1000, padding: 0.25,
      background: { src: null },
      tiles: [
        { texture: { src: 'two.webp' }, x: 300, y: 300, width: 900, height: 900, elevation: 10 },
        { texture: { src: 'one.webp' }, x: 300, y: 300, width: 900, height: 900, elevation: 0 },
        { texture: { src: 'bush.webp' }, x: 0, y: 0, width: 50, height: 50, elevation: -5 },
      ],
      walls: [{ c: [300, 300, 1200, 300] }],
    });

    expect(scene).toMatchObject({ background: 'one.webp', width: 900 });

    expect(
      convertScene(scene, { width: 1800, height: 1800 }).walls[0]?.wall.points,
    ).toEqual([0, 0, 1800, 0]);
  });
});

describe('этажи модуля Levels', () => {
  const farm = {
    name: 'Ферма', width: 1000, height: 1000, padding: 0,
    background: { src: 'field.webp' }, grid: { size: 100, distance: 5 },
    flags: { levels: { sceneLevels: [[0, 4, ''], [0, 9, ''], ['10', '19', 'Чердак'], [-10, -1, ''], [50, 60, 'Пусто']] } },
    tiles: [
      { texture: { src: 'loft.webp' }, x: 100, y: 200, width: 300, height: 300, elevation: 10 },
      { texture: { src: 'house.webp' }, x: 100, y: 200, width: 300, height: 300, elevation: 0 },
      { texture: { src: 'cellar.webp' }, x: 0, y: 0, width: 100, height: 100, flags: { levels: { rangeBottom: -10 } } },
      { texture: { src: 'tree.webp' }, x: 0, y: 0, width: 100, height: 100, elevation: 70 },
      { texture: { src: 'burnt.webp' }, hidden: true, x: 0, y: 0, width: 100, height: 100, elevation: 10 },
    ],
    walls: [
      { c: [0, 0, 9, 0], flags: { 'wall-height': { top: '9', bottom: '0' } } },
      { c: [0, 0, 9, 0], flags: { 'wall-height': { top: 4, bottom: 0 } } },
      { c: [0, 0, 9, 0], flags: { 'wall-height': { top: 19, bottom: 0 } } },
      { c: [0, 0, 9, 0] },
    ],
    drawings: [
      { x: 100, y: 200, shape: { type: 'r', width: 100, height: 100 }, elevation: 0, flags: { levels: { drawingMode: 2, rangeTop: 9 } } },
      { x: 0, y: 0, shape: { type: 'p', width: 50, height: 50, points: [0, 0, 50, 0, 50, 50, 0, 0] }, elevation: -10, flags: { levels: { drawingMode: 3, rangeTop: -1, elevatorFloors: '0,Вверх|-10,Вниз' } } },
      { x: 0, y: 0, shape: { type: 'r', width: 50, height: 50 }, flags: { levels: { drawingMode: 1, rangeTop: 19 } } },
    ],
    lights: [{ x: 5, y: 5, elevation: 12, config: { dim: 5 } }],
  };

  const scene = readScene(farm);
  const result = convertScene(scene, { width: 2000, height: 2000 });

  it('собирает этажи по высоте тайлов, пустые пропускает', () => {
    expect(scene.levels).toMatchObject([
      { name: 'Подвал', bottom: -10, wallHeight: 10, isBase: false },
      { name: '1-й этаж', bottom: 0, wallHeight: 10, isBase: true },
      { name: 'Чердак', bottom: 10, wallHeight: 10, isBase: false },
    ]);

    expect(
      [...result.floorTiles.values()].map((tiles) => tiles.map((tile) => tile.reference)),
    ).toEqual([['cellar.webp'], ['house.webp'], ['loft.webp']]);

    expect(result.floorTiles.get('levels:10')?.[0]).toMatchObject({
      x: 200, y: 400, width: 600, height: 600,
    });

    expect(result.warnings.join()).toContain('крон деревьев: 1');
  });

  it('кладёт крыши отдельным этажом над последним', () => {
    const roofed = readScene({
      ...farm,
      tiles: [
        ...farm.tiles,
        { texture: { src: 'main-roof.webp' }, x: 0, y: 0, width: 100, height: 100, elevation: 60, occlusion: { mode: 1, alpha: 0 } },
        { texture: { src: 'shed-roof.webp' }, x: 0, y: 0, width: 100, height: 100, elevation: 10 },
        { texture: { src: 'oak.webp' }, x: 0, y: 0, width: 100, height: 100, elevation: 60, occlusion: { mode: 1, alpha: 0.3 } },
      ],
    });

    expect(roofed.levels.at(-1)).toMatchObject({ name: 'Крыша', bottom: 60, isRoof: true });
    expect(roofed.crownCount).toBe(2);

    expect(roofed.floorTiles?.get('levels:roof')?.map((tile) => tile.reference)).toEqual([
      'shed-roof.webp', 'main-roof.webp',
    ]);

    // Стена без высоты кончается под крышей
    expect(
      convertScene(roofed, { width: 1000, height: 1000 }).walls.at(-1)?.levelIds,
    ).toEqual(['levels:-10', 'levels:0', 'levels:10']);
  });

  it('у одноэтажного дома этажей два: пол и крыша', () => {
    const house = readScene({
      flags: { levels: { sceneLevels: [[0, 10, 'Дом']] } },
      background: { src: 'a.webp' },
      tiles: [{ texture: { src: 'roof.webp' }, width: 9, height: 9, elevation: 10 }],
    });

    expect(house.levels.map((level) => [level.name, level.bottom, level.wallHeight])).toEqual([
      ['Дом', 0, 10], ['Крыша', 10, 10],
    ]);
  });

  it('ставит стены по высоте', () => {
    expect(result.walls.map(({ wall, levelIds }) => [levelIds, wall.height])).toEqual([
      [['levels:0'], undefined],
      [['levels:0'], 4],
      [['levels:0', 'levels:10'], undefined],
      [['levels:-10', 'levels:0', 'levels:10'], undefined],
    ]);

    expect(result.lights[0]?.levelId).toBe('levels:10');
  });

  it('делает из рисунков лестницы и лифты', () => {
    expect(result.passages).toMatchObject([
      { kind: 'climb', levelIds: ['levels:0', 'levels:10'] },
      { kind: 'elevator', levelIds: ['levels:-10', 'levels:0'] },
    ]);

    expect(result.passages[0]?.points[0]).toEqual({ x: 200, y: 400 });
    expect(result.passages[1]?.points).toHaveLength(3);
  });
});

describe('traceContours', () => {
  /** Разбирает рисунок из решёток. */
  const trace = (rows: string[], minimumArea = 1) =>
    traceContours(
      rows.flatMap((row) => [...row].map((cell) => cell === '#')),
      rows[0]?.length ?? 0,
      minimumArea,
    );

  it('обводит кольцо двумя контурами', () => {
    const contours = trace(['######', '######', '##..##', '##..##', '######', '######']);

    expect(contours).toEqual([
      [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }],
      expect.arrayContaining([{ x: 2, y: 2 }, { x: 4, y: 4 }]),
    ]);
  });

  it('не склеивает клетки, которые касаются углом', () => {
    expect(trace(['#.', '.#'])).toHaveLength(2);
  });

  it('отбрасывает мусор', () => {
    expect(trace(['###.#', '###..', '###..'], 4)).toHaveLength(1);
  });
});

describe('convertJournal', () => {
  it('оставляет ссылку вместо картинки из интернета', () => {
    const note = convertJournal(
      { _id: 'j', name: 'Арт', pages: [{ name: 'Дракон', type: 'image', src: 'https://example.com/a b.webp' }] },
      () => undefined,
    );

    expect(note.pages[0]?.content).toBe('[Открыть картинку](<https://example.com/a%20b.webp>)');
    expect(note.warnings).toEqual([]);
  });

  it('сортирует страницы и сообщает о потерянной картинке', () => {
    const note = convertJournal(
      {
        _id: 'j', name: 'Глава',
        pages: [
          { name: 'Б', type: 'text', sort: 2, text: { content: '<p>б</p>' } },
          { name: 'А', type: 'text', sort: 1, text: { content: '<p>а</p>' } },
          { name: 'Карта', type: 'image', sort: 3, src: 'нет.png' },
          { name: 'Файл', type: 'pdf', sort: 4 },
        ],
      },
      () => undefined,
    );

    expect(note.pages.map((page) => page.title)).toEqual(['А', 'Б']);
    expect(note.warnings).toHaveLength(2);
  });

  it('читает журнал до версии 10', () => {
    expect(
      convertJournal({ _id: 'j', name: 'Одна', content: '<p>текст</p>' }, () => undefined)
        .pages,
    ).toEqual([
      { title: 'Одна', content: 'текст', images: [], isHidden: false },
    ]);
  });

  it('делает из таблицы страницу', () => {
    const page = convertRollTable(
      {
        name: 'Встречи', formula: '1d6',
        results: [
          { range: [4, 6], text: 'орк' },
          { range: [1, 3], text: '<p>гоблин</p>' },
        ],
      },
      () => undefined,
    );

    expect(page.content).toBe(
      '| 1к6 | Результат |\n| --- | --- |\n| 1–3 | гоблин |\n| 4–6 | орк |',
    );
  });
});
