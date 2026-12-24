/**
 * Расстановка фишек Foundry на перенесённых сценах.
 *
 * Фишка VTTG — это всегда существо мира. Нужные существа берутся из паков того
 * же модуля и создаются в бестиарии мира, по одному на вид; фишки, которые в
 * Foundry жили отдельно от своего существа, ставятся его копиями.
 *
 * @module import/placeTokens
 */

import type { SceneToken } from '@/convert/scene';
import type { VttgModuleApi, VttgTokenPlacement } from '@/types/vttg';
import type { JsonRecord } from '@/util/json';
import type { LoadedModule } from './loadModule';
import type { ModuleImages } from './moduleImages';
import type { ImportReport, ProgressCallback } from './runImport';

import { convertCreature } from '@/dnd5e/creature';
import { TARGET_SYSTEM } from '@/output/buildPack';
import { documentName } from '@/output/collectEntries';
import { isRecord, pickString } from '@/util/json';
import { chooseDestination } from './loadModule';

/** Сколько ждать открытия сцены, мс */
const SCENE_OPEN_TIMEOUT = 15_000;

/** Как часто проверять, открылась ли сцена, мс */
const SCENE_OPEN_INTERVAL = 50;

/** Сколько имён ненайденных фишек называть в отчёте */
const LISTED_NAMES = 5;

/** Созданная сцена и фишки, которые на ней стояли */
export interface SceneCrowd {
  /** Id сцены VTTG */
  sceneId: string;
  /** Название */
  name: string;
  /** Фишки */
  tokens: SceneToken[];
  /** Уровень Foundry → этаж VTTG; пусто — сцена одноэтажная */
  floorIds: ReadonlyMap<string, string>;
}

/** Ищет существо модуля для фишки */
type ActorFinder = (token: SceneToken) => JsonRecord | undefined;

/**
 * Готовит поиск существ по всем пакам модуля, а не только выбранным: фишке
 * нужно существо, даже если компендиум не собирается.
 *
 * @param loaded - модуль
 * @returns поиск: по id, а без него — по имени, если оно в модуле одно
 */
export function createActorFinder(loaded: LoadedModule): ActorFinder {
  const byId = new Map<string, JsonRecord>();
  const byName = new Map<string, Set<string>>();

  for (const { pack, documents } of loaded.packs) {
    for (const document of documents) {
      const { data } = document;

      if (
        document.kind !== 'Actor'
        || pickString(data, 'type') !== 'npc'
        || chooseDestination(document, pack.system) !== 'compendium'
      ) {
        continue;
      }

      const id = pickString(data, '_id');
      const name = documentName(data);

      byId.set(id, data);
      byName.set(name, (byName.get(name) ?? new Set()).add(id));
    }
  }

  return (token) => {
    const direct = byId.get(token.actorId);

    if (direct) {
      return direct;
    }

    const [onlyId, ...others] = byName.get(token.name) ?? [];

    return onlyId !== undefined && others.length === 0
      ? byId.get(onlyId)
      : undefined;
  };
}

/**
 * Открывает сцену и ждёт, пока она станет текущей.
 *
 * @param api - API модуля
 * @param sceneId - сцена
 * @throws Error если сцена не открылась вовремя
 */
async function openScene(api: VttgModuleApi, sceneId: string): Promise<void> {
  api.scene.openScene(sceneId);

  const deadline = Date.now() + SCENE_OPEN_TIMEOUT;

  while (api.scene.getCurrentScene()?.id !== sceneId) {
    if (Date.now() > deadline) {
      throw new Error('сцена не открылась, фишки не расставлены');
    }

    await new Promise((resolve) => setTimeout(resolve, SCENE_OPEN_INTERVAL));
  }
}

/**
 * Создаёт существо мира по существу Foundry.
 *
 * @param api - API модуля
 * @param actor - существо Foundry
 * @param tokenImage - картинка фишки на случай, если у существа своей нет
 * @param images - загрузчик
 * @returns id существа
 */
async function createCreature(
  api: VttgModuleApi,
  actor: JsonRecord,
  tokenImage: string,
  images: ModuleImages,
): Promise<string> {
  const references = new Set<string>([tokenImage]);

  // Первый проход только собирает ссылки: загрузка асинхронная, а перевод — нет
  convertCreature(actor, {
    sourceKey: '',
    resolveImage: (reference) => {
      references.add(reference);

      return undefined;
    },
  });

  for (const reference of references) {
    // Значков Foundry (`icons/…`) в модуле нет — это не потеря
    if (images.isAvailable(reference)) {
      await images.upload(reference);
    }
  }

  const { entry } = convertCreature(actor, {
    sourceKey: '',
    resolveImage: images.addressOf,
  });

  // Id и вид проставит хост; источника записи в мире нет
  const {
    id: _id,
    entityType: _entityType,
    sourceKey: _sourceKey,
    token,
    ...fields
  } = entry;

  const tokenFields = isRecord(token) ? token : {};

  const created = await api.creatures.create({
    ...fields,
    isReadOnly: false,
    token: {
      ...tokenFields,
      imageUrl:
        pickString(tokenFields, 'imageUrl')
        || (images.addressOf(tokenImage) ?? ''),
    },
  });

  return created.id;
}

/**
 * Расставляет фишки на всех перенесённых сценах и возвращает мастера туда,
 * где он был.
 *
 * @param api - API модуля
 * @param loaded - модуль
 * @param crowds - сцены с фишками
 * @param images - загрузчик
 * @param report - отчёт; пополняется
 * @param onProgress - ход
 */
export async function placeTokens(
  api: VttgModuleApi,
  loaded: LoadedModule,
  crowds: readonly SceneCrowd[],
  images: ModuleImages,
  report: ImportReport,
  onProgress: ProgressCallback,
): Promise<void> {
  const populated = crowds.filter((crowd) => crowd.tokens.length > 0);

  if (populated.length === 0) {
    return;
  }

  if (api.system.getActiveSystemId() !== TARGET_SYSTEM) {
    report.warnings.push(
      'Фишки не расставлены: существа модуля сделаны для D&D 5e, а у мира другая система',
    );

    return;
  }

  const findActor = createActorFinder(loaded);
  const initialSceneId = api.scene.getCurrentScene()?.id;
  /** Существо Foundry → id в мире; неудача тоже запоминается */
  const creatureIds = new Map<JsonRecord, Promise<string>>();

  for (const [index, crowd] of populated.entries()) {
    onProgress(`Фишки «${crowd.name}»`, index / populated.length);

    const missingNames: string[] = [];
    const failures = new Set<string>();
    const placedCreatures = new Set<string>();

    const matched = crowd.tokens.flatMap((token) => {
      const actor = findActor(token);

      if (!actor) {
        missingNames.push(token.name || 'без имени');
      }

      return actor ? [{ token, actor }] : [];
    });

    try {
      if (matched.length > 0) {
        await openScene(api, crowd.sceneId);
      }

      for (const { token, actor } of matched) {
        try {
          let pending = creatureIds.get(actor);

          if (!pending) {
            pending = createCreature(api, actor, token.image, images);
            creatureIds.set(actor, pending);
            await pending;
            report.creatureCount++;
          }

          const creatureId = await pending;

          const floorId = crowd.floorIds.get(token.levelId);

          const placement: VttgTokenPlacement = {
            x: token.x,
            y: token.y,
            hidden: token.isHidden,
            rotation: token.rotation,
            ...(token.disposition ? { disposition: token.disposition } : {}),
            ...(floorId ? { floorId } : {}),
          };

          // Своя фишка у существа на сцене одна: вторая связанная — уже копия
          if (token.isLinked && !placedCreatures.has(creatureId)) {
            api.tokens.place(crowd.sceneId, {
              actorId: creatureId,
              ...placement,
            });

            placedCreatures.add(creatureId);
          } else {
            await api.tokens.placeCopy(crowd.sceneId, {
              creatureId,
              ...placement,
              ...(token.hitPoints ? { resourceOverride: token.hitPoints } : {}),
            });
          }

          report.tokenCount++;
        } catch (error) {
          failures.add(
            `${token.name || documentName(actor)} — ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      failures.add(error instanceof Error ? error.message : String(error));
    }

    if (missingNames.length > 0) {
      const names = [...new Set(missingNames)];

      report.warnings.push(
        `Сцена «${crowd.name}»: фишек без существа в модуле — ${missingNames.length} (${names.slice(0, LISTED_NAMES).join(', ')}${names.length > LISTED_NAMES ? '…' : ''}), расставьте их сами`,
      );
    }

    for (const failure of failures) {
      report.warnings.push(`Фишки сцены «${crowd.name}»: ${failure}`);
    }
  }

  if (initialSceneId) {
    api.scene.openScene(initialSceneId);
  }
}
