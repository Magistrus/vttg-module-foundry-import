import type { FormulaOwner } from './formula';
import type { EntryContext } from './types';

import { describe, expect, it } from 'vitest';

import { convertCreature, formatChallenge, toAlignment } from './creature';
import { convertFormula, markAsHealing, multiplyDice } from './formula';
import { convertItem } from './item';
import { convertSpell } from './spell';

const context: EntryContext = {
  sourceKey: 'mod',
  resolveImage: () => undefined,
};

const creature: FormulaOwner = {
  kind: 'creature',
  modifier: 3,
  modifiers: { str: 3, dex: 1 },
  proficiency: 2,
};

describe('формулы', () => {
  it.each<[string, FormulaOwner, string | undefined]>([
    ['1d8 + @mod', { kind: 'weapon' }, '1к8'],
    ['@mod + 1d8 + 2', { kind: 'weapon' }, '1к8+2'],
    ['d6[огонь] + 1d4', { kind: 'weapon' }, '1к6+1к4'],
    ['1d8 + @mod', { kind: 'spell' }, '1к8+@mod.spell'],
    ['2d6 + @mod + 1', creature, '2к6+4'],
    ['1d4 + @abilities.dex.mod', creature, '1к4+1'],
    ['1d6 + @scale.rogue.sneak', { kind: 'weapon' }, undefined],
    ['(@item.level)d6', { kind: 'spell' }, undefined],
    ['2d6r1', { kind: 'weapon' }, undefined],
    ['@mod', { kind: 'weapon' }, undefined],
    ['1d6 - 1', { kind: 'weapon' }, '1к6-1'],
  ])('%s', (raw, owner, expected) => {
    expect(convertFormula(raw, owner)).toBe(expected);
  });

  it('помечает лечение и растит кубики', () => {
    expect(markAsHealing('1к8+@mod.spell', false)).toBe('1к8@heal+@mod.spell');
    expect(markAsHealing('5', true)).toBe('5@heal.temp');
    expect(multiplyDice('1к10', 3)).toBe('3к10');
    expect(multiplyDice('1к4+1к6', 2)).toBeUndefined();
  });
});

describe('предметы', () => {
  it('старое оружие', () => {
    const result = convertItem(
      {
        name: 'Longsword +1', type: 'weapon',
        data: {
          description: { value: '<p>Меч</p>' }, weaponType: 'martialM',
          properties: { ver: true, mgc: true }, actionType: 'mwak',
          damage: { parts: [['1d8 + @mod', 'slashing']], versatile: '1d10 + @mod' },
          price: '15', weight: 3, rarity: 'Very Rare', attunement: 1,
          range: { value: 5, units: 'ft' },
        },
      },
      context,
    );

    expect(result?.entry).toMatchObject({
      type: 'weapon', baseType: 'longsword', weaponCategory: 'martial',
      rangeType: 'melee', reach: 5, cost: '15 зм', weight: 3,
      rarity: 'very-rare', magicAttunement: 'required', isMagical: true,
      weaponProperties: ['versatile', 'magical'],
      damageParts: [
        { formula: '1к8', type: 'slashing', versatileFormula: '1к10' },
      ],
    });
  });

  it('оружие версии 4: базовый урон и пустой урон двумя руками', () => {
    const result = convertItem(
      {
        name: 'Боевой посох', type: 'weapon',
        system: {
          description: { value: '' },
          type: { value: 'simpleM', baseItem: 'quarterstaff' },
          properties: ['ver'],
          damage: {
            base: { number: 1, denomination: 6, bonus: '', types: ['bludgeoning'] },
            versatile: { number: null, denomination: null, bonus: '' },
          },
          price: { value: 2, denomination: 'sp' },
          weight: { value: 2, units: 'kg' },
          activities: {
            a: {
              type: 'attack', attack: { type: { value: 'melee' } },
              damage: {
                includeBase: true,
                parts: [{ number: 1, denomination: 4, types: ['fire', 'cold'] }],
              },
            },
          },
        },
      },
      context,
    );

    expect(result?.entry).toMatchObject({
      baseType: 'quarterstaff', cost: '2 см', weight: 4,
      damageParts: [
        { formula: '1к6', type: 'bludgeoning', versatileFormula: '1к8' },
        { formula: '1к4', type: 'choice' },
      ],
    });
  });

  it('доспехи, инструменты, черты и неподдержанное', () => {
    expect(
      convertItem(
        {
          name: 'Полулаты', type: 'equipment',
          system: { type: { value: 'medium' }, armor: { value: 15, dex: 2 } },
        },
        context,
      )?.entry,
    ).toMatchObject({
      equipmentCategory: 'medium', baseArmorAC: 15, maxDexBonus: 2,
    });

    expect(
      convertItem(
        {
          name: "Thieves' Tools", type: 'tool',
          system: { baseItem: 'thief', ability: 'dex' },
        },
        context,
      )?.entry,
    ).toMatchObject({
      baseToolType: 'thieves-tools', toolAbility: 'dexterity',
    });

    expect(
      convertItem({ name: 'Черта', type: 'feat', system: {} }, context)?.entry,
    ).toMatchObject({ type: 'feat', featureType: 'feat' });

    expect(
      convertItem({ name: 'Воин', type: 'class', system: {} }, context),
    ).toBeUndefined();
  });
});

describe('заклинания', () => {
  it('старое: область, спасбросок, рост за круг', () => {
    const { entry } = convertSpell(
      {
        name: 'Fireball', type: 'spell',
        data: {
          description: { value: '<p>or half as much damage</p>' }, level: 3,
          school: 'evo', components: { vocal: true, somatic: true, material: true },
          materials: { value: 'гуано' }, activation: { type: 'action', cost: 1 },
          range: { value: 150, units: 'ft' }, duration: { units: 'inst' },
          target: { value: 20, units: 'ft', type: 'sphere' }, actionType: 'save',
          damage: { parts: [['8d6', 'fire']] },
          save: { ability: 'dex', scaling: 'spell' },
          scaling: { mode: 'level', formula: '1d6' },
        },
      },
      context,
    );

    expect(entry).toMatchObject({
      level: 3, school: 'evocation', range: 150, rangeUnit: 'ft',
      durationUnit: 'instantaneous', targetType: 'area',
      areaOfEffect: { shape: 'circle', size: 20, unit: 'ft' },
      saveType: 'dexterity', saveEffect: 'half',
      damageParts: [{ formula: '8к6', type: 'fire' }],
      scaling: { additionalDice: '1к6' },
      components: { verbal: true, somatic: true, material: true },
    });
  });

  it('версия 4: заговор с атакой растёт по уровням', () => {
    const { entry } = convertSpell(
      {
        name: 'Огненный снаряд', type: 'spell',
        system: {
          level: 0, school: 'evo', properties: ['vocal', 'concentration'],
          range: { value: '120', units: 'ft' },
          activation: { type: 'action', value: 1 },
          duration: { value: '1', units: 'minute' },
          activities: {
            a: {
              type: 'attack',
              attack: { type: { value: 'ranged', classification: 'spell' } },
              damage: {
                parts: [
                  {
                    number: 1, denomination: 10, types: ['fire'],
                    scaling: { mode: 'whole', number: 1 },
                  },
                ],
              },
            },
          },
        },
      },
      context,
    );

    expect(entry).toMatchObject({
      deliveryType: 'ranged', concentration: true, durationValue: 1,
      damageParts: [{ formula: '1к10', type: 'fire' }],
      cantripScalingTiers: [
        { level: 5, parts: [{ formula: '2к10' }] },
        { level: 11, parts: [{ formula: '3к10' }] },
        { level: 17, parts: [{ formula: '4к10' }] },
      ],
    });
  });

  it('лечение касанием', () => {
    const { entry } = convertSpell(
      {
        name: 'Лечение', type: 'spell',
        data: {
          level: 1, range: { units: 'touch' }, actionType: 'heal',
          damage: { parts: [['1d8 + @mod', 'healing']] },
        },
      },
      context,
    );

    expect(entry).toMatchObject({
      rangeSpecial: 'касание', deliveryType: 'touch',
      damageParts: [{ formula: '1к8@heal+@mod.spell' }],
    });
  });
});

describe('существа', () => {
  it('считает атаку, урон, доспех и раскладывает умения', () => {
    const { entry } = convertCreature(
      {
        name: 'Огр-страж', type: 'npc',
        system: {
          abilities: {
            str: { value: 19 }, dex: { value: 8, proficient: 1 },
            con: { value: 16 }, wis: { value: 7 },
          },
          attributes: {
            ac: { calc: 'default' }, hp: { max: 59, formula: '7d10 + 21' },
            movement: { walk: 40, units: 'ft' }, senses: { darkvision: 60 },
          },
          details: {
            cr: 2, alignment: 'Chaotic Evil', type: { value: 'giant' },
          },
          traits: {
            size: 'lg', languages: { value: ['common', 'giant'] },
            dr: { value: ['fire', 'physical'] }, ci: { value: ['charmed'] },
          },
          resources: { legact: { max: 2 } },
          skills: { prc: { value: 1 } },
        },
        items: [
          {
            name: 'Палица', type: 'weapon',
            system: {
              actionType: 'mwak', activation: { type: 'action' },
              damage: { parts: [['2d8 + @mod', 'bludgeoning']] },
              range: { value: 5 }, proficient: true,
            },
          },
          {
            name: 'Рёв', type: 'feat',
            system: {
              activation: { type: 'action' }, recharge: { value: 5 },
              save: { ability: 'wis', scaling: 'con' }, actionType: 'save',
            },
          },
          {
            name: 'Топот', type: 'feat',
            system: { activation: { type: 'legendary' } },
          },
          { name: 'Чутьё', type: 'feat', system: {} },
          {
            name: 'Кольчуга', type: 'equipment',
            system: {
              equipped: true, armor: { value: 16 }, type: { value: 'heavy' },
            },
          },
        ],
      },
      context,
    );

    expect(entry).toMatchObject({
      type: 'creature',
      header: 'Большой великан, хаотично-злое',
      description: '**Снаряжение:** Кольчуга',
      token: { scale: 2 },
      system: {
        armorClass: { value: 16 },
        hitPoints: { formula: '7к10 + 21', max: 59, hitDie: 10, bonus: 21 },
        challengeRating: '2', savingThrows: ['dexterity'],
        languages: ['Общий', 'Гигантский'],
        defenses: { resistances: ['fire'], conditionImmunities: ['charmed'] },
        senses: 'тёмное зрение 60 фт., пассивная Внимательность 10',
        actions: [
          {
            name: 'Палица', attackBonus: 6, reach: 5, rangeType: 'melee',
            damageParts: [{ formula: '2к8+4', type: 'bludgeoning' }],
          },
          { name: 'Рёв (перезарядка 5–6)', saveType: 'wisdom', saveDC: 13 },
        ],
        traits: [{ name: 'Чутьё' }, { name: 'Защита' }],
        legendary: { count: 2, actions: [{ name: 'Топот' }] },
      },
    });
  });

  it('фиксированную сложность без числа берёт из текста', () => {
    const { entry } = convertCreature(
      {
        name: 'Дракон', type: 'npc',
        system: { details: { cr: 14 }, attributes: { hp: { max: 1 } } },
        items: ['<p>DC 18 Dexterity</p>', '<p>без числа</p>'].map((value) => ({
          name: 'Дыхание', type: 'feat',
          system: {
            description: { value }, activation: { type: 'action' },
            save: { ability: 'dex', dc: null, scaling: 'flat' },
          },
        })),
      },
      context,
    );

    expect(entry).toMatchObject({
      system: { actions: [{ saveDC: 18 }, { saveType: 'dexterity' }] },
    });

    expect(JSON.stringify(entry).match(/saveDC/g)).toHaveLength(1);
  });

  it('ячейки заклинаний становятся использованиями', () => {
    const { entry } = convertCreature(
      {
        name: 'Маг', type: 'npc',
        system: {
          abilities: { int: { value: 17 } },
          attributes: { spellcasting: 'int', hp: { max: 40 }, ac: { flat: 12 } },
          details: { cr: 6 }, spells: { spell1: { value: 4, max: 4 } },
        },
        items: [
          { name: 'Щит', type: 'spell', system: { level: 1 } },
          { name: 'Щит', type: 'spell', system: { level: 1, uses: { max: 1, per: 'day' } } },
          { name: 'Свет', type: 'spell', system: { level: 0 } },
        ],
      },
      context,
    );

    expect(entry).toMatchObject({
      system: {
        spellcasting: { ability: 'intelligence', saveDC: 14, attackBonus: 6 },
      },
      spells: [
        { id: 'schit', uses: { max: 4, recovery: 'longRest' } },
        { id: 'schit-2', uses: { max: 1 } },
        { id: 'svet', uses: { recovery: 'atWill' } },
      ],
    });
  });

  it.each([[0.125, '1/8'], [0.25, '1/4'], [0.5, '1/2'], [0, '0'], [21, '21']])(
    'опасность %s',
    (value, expected) => {
      expect(formatChallenge(value)).toBe(expected);
    },
  );

  it.each([
    ['Lawful Evil', 'lawful-evil'], ['Neutral', 'true-neutral'],
    ['Any alignment', 'any'], ['', 'unaligned'],
    ['хаотично-добрый', 'chaotic-good'],
  ])('мировоззрение %s', (text, expected) => {
    expect(toAlignment(text)).toBe(expected);
  });
});
