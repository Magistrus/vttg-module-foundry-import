/**
 * Точка входа модуля «Импорт из Foundry VTT».
 *
 * Регистрирует кнопку в тулбаре сцены и окно мастера переноса.
 *
 * @module main
 */

import type { VttgModuleApi } from './types/vttg';

import { defineComponent, h, markRaw } from 'vue';

import ImportModal from './ui/ImportModal.vue';
import ToolbarButton from './ui/ToolbarButton.vue';

/** ID модуля — должен совпадать с `id` в module.json */
const MODULE_ID = 'foundry-import';

/** Порядок кнопки в тулбаре: сразу после «Импорта карт» */
const TOOLBAR_ORDER = 61;

/** Подпись кнопки и окна */
const TITLE = 'Импорт из Foundry VTT';

VTTModules.register(MODULE_ID, (api: VttgModuleApi) => {
  /** ID открытого окна — чтобы второй клик не плодил копии */
  let openedModalId: string | null = null;

  /** Открывает окно мастера. */
  function openImportModal(): void {
    if (openedModalId) {
      api.modals.close(openedModalId);
    }

    openedModalId = api.modals.open({
      title: TITLE,
      component: markRaw(ImportModal),
      props: { api },
    });
  }

  // Слот отдаёт компоненту только контекст тулбара, а слушателей не вешает
  const toolbarEntry = defineComponent({
    name: 'FoundryImportToolbarButton',
    inheritAttrs: false,
    props: {
      isAdmin: { type: Boolean, default: false },
    },
    setup(toolbarProps) {
      return () =>
        h(ToolbarButton, {
          isAdmin: toolbarProps.isAdmin,
          onOpen: openImportModal,
        });
    },
  });

  api.extensions.register({
    slotName: 'toolbar:buttons',
    component: markRaw(toolbarEntry),
    order: TOOLBAR_ORDER,
    label: TITLE,
  });
});
