/**
 * Подделки для тестов: файлы модуля и API хоста.
 *
 * @module testing/fakes
 */

import type { ModuleFiles } from '@/archive/moduleFiles';
import type {
  VttgFloorInput,
  VttgLightInput,
  VttgModuleApi,
  VttgPageInput,
  VttgSceneInput,
  VttgStructureInput,
  VttgWallInput,
} from '@/types/vttg';

import { strToU8 } from 'fflate';

/**
 * Собирает файлы модуля из памяти.
 *
 * @param files - путь → содержимое; объект превращается в JSON
 * @returns файлы модуля
 */
export function fakeFiles(files: Record<string, unknown>): ModuleFiles {
  const contents = new Map(
    Object.entries(files).map(([path, value]) => [
      path,
      value instanceof Uint8Array
        ? value
        : strToU8(typeof value === 'string' ? value : JSON.stringify(value)),
    ]),
  );

  return {
    manifestName: 'module.json',
    paths: [...contents.keys()],
    read: async (path) => contents.get(path),
  };
}

/** Что хост получил от модуля */
export interface HostCalls {
  scenes: VttgSceneInput[];
  walls: VttgWallInput[];
  lights: VttgLightInput[];
  notes: Array<{ title: string; pages: VttgPageInput[]; isHidden: boolean }>;
  pins: Array<{ noteId: string; pageId?: string; sceneId: string; x: number; y: number }>;
  uploads: string[];
  creatures: Array<Record<string, unknown>>;
  tokens: Array<Record<string, unknown>>;
  opened: string[];
  structures: VttgStructureInput[];
  floors: Array<Partial<VttgFloorInput> & { id: string }>;
}

/**
 * Создаёт хост, запоминающий вызовы.
 *
 * @param isGM - мастер ли пользователь
 * @returns API и вызовы
 */
export function fakeHost(isGM = true): {
  api: VttgModuleApi;
  calls: HostCalls;
} {
  const calls: HostCalls = {
    scenes: [], walls: [], lights: [], notes: [], pins: [], uploads: [],
    creatures: [], tokens: [], opened: [], floors: [], structures: [],
  };

  const knownFloors = [{ id: 'base' }];
  let openSceneId = 'start';

  /** Как хост, пускает фишки только на открытую сцену. */
  const requireOpen = (sceneId: string): void => {
    if (sceneId !== openSceneId) {
      throw new Error('сцена не открыта');
    }
  };

  const api: VttgModuleApi = {
    scene: {
      isGM: () => isGM,
      createScene: async (input) => {
        calls.scenes.push(input);

        return { id: `scene-${calls.scenes.length}` };
      },
      addWalls: (_sceneId, walls) => {
        for (const { floorId } of walls) {
          if (floorId && !knownFloors.some((floor) => floor.id === floorId)) {
            throw new Error(`нет этажа «${floorId}»`);
          }
        }

        calls.walls.push(...walls);

        return [];
      },
      openScene: (sceneId) => {
        calls.opened.push(sceneId);
        // Сцена открывается не мгновенно
        setTimeout(() => {
          openSceneId = sceneId;
        }, 5);

        return true;
      },
      getCurrentScene: () => ({ id: openSceneId }),
      structures: {
        batch: async (_sceneId, { create }) => {
          calls.structures.push(...create);

          return create.map((_entry, index) => `structure-${index}`);
        },
      },
      floors: {
        getFloors: () => knownFloors,
        create: async (_sceneId, input) => {
          const id = `floor-${calls.floors.length}`;

          calls.floors.push({ ...input, id });
          // Рассылка догоняет ответ сервера не сразу
          setTimeout(() => knownFloors.push({ id }), 5);

          return id;
        },
        update: async (_sceneId, id, patch) => {
          calls.floors.push({ ...patch, id });
        },
      },
      addLights: (_sceneId, lights) => {
        calls.lights.push(...lights);

        return [];
      },
    },
    creatures: {
      create: async (input) => {
        calls.creatures.push(input);

        return { id: `creature-${calls.creatures.length}` };
      },
    },
    tokens: {
      place: (sceneId, input) => {
        requireOpen(sceneId);
        calls.tokens.push({ ...input });

        return 'token';
      },
      placeCopy: async (sceneId, input) => {
        requireOpen(sceneId);
        calls.tokens.push({ ...input });

        return { tokenId: 'token', creatureId: 'copy' };
      },
    },
    system: { getActiveSystemId: () => 'dnd5e-2024' },
    journal: {
      createFolder: async () => ({ ok: true, folderId: 'folder-1' }),
      createNote: async (draft) => {
        calls.notes.push(draft);

        return { ok: true, noteId: `note-${calls.notes.length}` };
      },
      getNote: (noteId) => {
        const note = calls.notes[Number(noteId.split('-')[1]) - 1];

        return note
          ? { pages: note.pages.map((_page, index) => ({ id: `${noteId}-page-${index + 1}` })) }
          : null;
      },
      pins: {
        place: async (input) => {
          const isOccupied = calls.pins.some(
            (pin) => pin.x === input.x && pin.y === input.y,
          );

          if (isOccupied) {
            return { ok: false, reason: 'occupied' };
          }

          calls.pins.push(input);

          return { ok: true, pinId: 'pin' };
        },
      },
    },
    assets: {
      upload: async (folder, name) => {
        calls.uploads.push(`${folder}/${name}`);

        return { relativePath: `${folder}/${name}` };
      },
      resolveUrl: (path) => `http://localhost/world/${path}`,
    },
    modals: { open: () => 'modal', close: () => {} },
    notifications: { error: () => {}, success: () => {} },
    extensions: { register: () => {} },
  };

  return { api, calls };
}
