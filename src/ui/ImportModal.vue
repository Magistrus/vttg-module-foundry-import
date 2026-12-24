<script setup lang="ts">
  /**
   * Мастер переноса: выбор модуля Foundry, выбор паков, ход и отчёт.
   */

  import type { ModuleFiles } from '@/archive/moduleFiles';
  import type { Destination, LoadedModule } from '@/import/loadModule';
  import type { ImportReport } from '@/import/runImport';
  import type { VttgModuleApi } from '@/types/vttg';

  import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';

  import { openFolder, openZip } from '@/archive/moduleFiles';
  import { loadModule } from '@/import/loadModule';
  import { runImport } from '@/import/runImport';
  import { parseWebAddress } from '@/import/webImages';

  const props = defineProps<{
    /** API модуля, выданное хостом */
    api: VttgModuleApi;
  }>();

  /** Подписи назначений в списке паков */
  const DESTINATION_LABELS: Readonly<Record<Destination, string>> = {
    scenes: 'сцен',
    journals: 'журналов',
    tables: 'таблиц',
    compendium: 'записей D&D 5e',
    unsupported: 'не переносится',
  };

  /** Порядок назначений в списке паков */
  const DESTINATIONS: readonly Destination[] = [
    'scenes',
    'journals',
    'tables',
    'compendium',
    'unsupported',
  ];

  /** Сколько предупреждений показывать сразу */
  const VISIBLE_WARNINGS = 8;

  const isGM = props.api.scene.isGM();
  const isDragging = ref(false);
  const isBusy = ref(false);
  const stageLabel = ref('');
  const stageProgress = ref(0);
  const errorText = ref('');
  const loaded = shallowRef<LoadedModule | null>(null);
  const report = shallowRef<ImportReport | null>(null);
  const packUrl = ref('');
  const selectedPacks = ref<number[]>([]);
  const withScenes = ref(true);
  const withTokens = ref(true);
  const withJournals = ref(true);
  /** Выключен, пока мастер сам не разрешит обращаться к чужим сайтам */
  const withWebImages = ref(false);
  const withCompendium = ref(true);
  const areAllWarningsShown = ref(false);

  /** Паки для списка */
  const packRows = computed(() =>
    (loaded.value?.packs ?? []).map((entry, index) => ({
      index,
      label: entry.pack.label,
      error: entry.error,
      isEmpty: entry.documents.length === 0,
      contents: DESTINATIONS.filter((destination) => entry.counts[destination] > 0)
        .map(
          (destination) =>
            `${DESTINATION_LABELS[destination]}: ${entry.counts[destination]}`,
        )
        .join(', '),
    })),
  );

  /** Сколько документов каждого назначения выбрано */
  const totals = computed(() => {
    const sums = { scenes: 0, tokens: 0, journals: 0, compendium: 0 };

    for (const index of selectedPacks.value) {
      const entry = loaded.value?.packs[index];
      const counts = entry?.counts;

      sums.scenes += counts?.scenes ?? 0;
      sums.tokens += entry?.tokenCount ?? 0;
      sums.journals += (counts?.journals ?? 0) + (counts?.tables ?? 0);
      sums.compendium += counts?.compendium ?? 0;
    }

    return sums;
  });

  /** Картинки выбранных журналов, которых в модуле нет, а есть ссылка */
  const webImages = computed(() => [
    ...new Set(
      selectedPacks.value.flatMap(
        (index) => loaded.value?.packs[index]?.webImages ?? [],
      ),
    ),
  ]);

  /** Сайты, к которым придётся обратиться */
  const webHosts = computed(() =>
    [
      ...new Set(
        webImages.value.flatMap(
          (reference) => parseWebAddress(reference)?.hostname ?? [],
        ),
      ),
    ].join(', '),
  );

  /** Есть ли что переносить */
  const canImport = computed(
    () =>
      isGM
      && !isBusy.value
      && ((withScenes.value && totals.value.scenes > 0)
        || (withJournals.value && totals.value.journals > 0)
        || (withCompendium.value && totals.value.compendium > 0)),
  );

  /** Предупреждения отчёта, видимые сейчас */
  const visibleWarnings = computed(() => {
    const warnings = report.value?.warnings ?? [];

    return areAllWarningsShown.value
      ? warnings
      : warnings.slice(0, VISIBLE_WARNINGS);
  });

  /** Сколько предупреждений скрыто */
  const hiddenWarningCount = computed(
    () => (report.value?.warnings.length ?? 0) - visibleWarnings.value.length,
  );

  /** Непереносимое одной строкой */
  const unsupportedText = computed(() =>
    [...(report.value?.unsupported ?? [])]
      .map(([label, count]) => `${label} — ${count}`)
      .join(', '),
  );

  /** Состав архива одной строкой */
  const packContents = computed(() =>
    [...(report.value?.pack?.counts ?? [])]
      .map(([label, count]) => `${label.toLowerCase()} — ${count}`)
      .join(', '),
  );

  /**
   * Показывает ход работы.
   *
   * @param label - что делается
   * @param progress - доля 0–1
   */
  function showProgress(label: string, progress: number): void {
    stageLabel.value = label;
    stageProgress.value = progress;
  }

  /** Убирает прошлый отчёт и освобождает память архива. */
  function clearReport(): void {
    report.value = null;
    areAllWarningsShown.value = false;

    if (packUrl.value) {
      URL.revokeObjectURL(packUrl.value);
      packUrl.value = '';
    }
  }

  /**
   * Читает модуль и отмечает все паки, в которых есть что переносить.
   *
   * @param open - открывает архив или папку
   */
  async function readModule(open: () => Promise<ModuleFiles>): Promise<void> {
    clearReport();
    errorText.value = '';
    loaded.value = null;
    withWebImages.value = false;
    isBusy.value = true;
    showProgress('Чтение модуля', 0);

    try {
      const module = await loadModule(await open(), (label, progress) =>
        showProgress(`Чтение: ${label}`, progress),
      );

      loaded.value = module;

      selectedPacks.value = module.packs.flatMap((entry, index) =>
        entry.documents.length > entry.counts.unsupported ? [index] : [],
      );
    } catch (error) {
      errorText.value = error instanceof Error ? error.message : String(error);
    } finally {
      isBusy.value = false;
    }
  }

  /**
   * Читает выбранный архив.
   *
   * @param file - архив
   */
  async function readArchive(file: File | undefined): Promise<void> {
    if (file && !isBusy.value) {
      await readModule(async () =>
        openZip(new Uint8Array(await file.arrayBuffer())),
      );
    }
  }

  /**
   * Обрабатывает выбор архива.
   *
   * @param event - событие поля
   */
  async function handleArchiveInput(event: Event): Promise<void> {
    if (event.target instanceof HTMLInputElement) {
      const file = event.target.files?.[0];

      // Иначе повторный выбор того же файла не даст события
      event.target.value = '';
      await readArchive(file);
    }
  }

  /**
   * Обрабатывает выбор папки.
   *
   * @param event - событие поля
   */
  async function handleFolderInput(event: Event): Promise<void> {
    if (event.target instanceof HTMLInputElement) {
      const files = [...(event.target.files ?? [])];

      event.target.value = '';

      if (files.length > 0) {
        await readModule(async () => openFolder(files));
      }
    }
  }

  /**
   * Обрабатывает перетаскивание архива.
   *
   * @param event - событие
   */
  async function handleDrop(event: DragEvent): Promise<void> {
    isDragging.value = false;
    await readArchive(event.dataTransfer?.files[0]);
  }

  /** Переносит выбранное. */
  async function startImport(): Promise<void> {
    if (!loaded.value || !canImport.value) {
      return;
    }

    clearReport();
    errorText.value = '';
    isBusy.value = true;

    try {
      const result = await runImport(
        props.api,
        loaded.value,
        {
          packIndexes: new Set(selectedPacks.value),
          scenes: withScenes.value,
          tokens: withTokens.value,
          journals: withJournals.value,
          webImages: withWebImages.value,
          compendium: withCompendium.value,
        },
        showProgress,
      );

      if (result.pack) {
        packUrl.value = URL.createObjectURL(
          new Blob([result.pack.data], { type: 'application/zip' }),
        );
      }

      report.value = result;
      props.api.notifications.success('Перенос из Foundry завершён');
    } catch (error) {
      errorText.value = error instanceof Error ? error.message : String(error);
      props.api.notifications.error('Перенос не удался', errorText.value);
    } finally {
      isBusy.value = false;
    }
  }

  /** Показывает все предупреждения. */
  function showAllWarnings(): void {
    areAllWarningsShown.value = true;
  }

  onBeforeUnmount(clearReport);
</script>

<template>
  <div class="fi-root">
    <p
      v-if="!isGM"
      class="fi-alert fi-alert--error"
    >
      Перенос доступен только мастеру.
    </p>

    <template v-else>
      <label
        class="fi-drop"
        :class="{ 'fi-drop--active': isDragging }"
        @dragover.prevent="isDragging = true"
        @dragleave.prevent="isDragging = false"
        @drop.prevent="handleDrop"
      >
        <input
          class="fi-file"
          type="file"
          accept=".zip"
          :disabled="isBusy"
          @change="handleArchiveInput"
        >

        <span class="fi-drop__title">
          Перетащите zip-архив модуля Foundry или нажмите, чтобы выбрать
        </span>

        <span class="fi-hint">
          Код модуля (скрипты, макросы) не переносится — только содержимое
        </span>
      </label>

      <label class="fi-folder">
        <input
          class="fi-file"
          type="file"
          webkitdirectory
          :disabled="isBusy"
          @change="handleFolderInput"
        >
        или выберите папку модуля из Data/modules
      </label>
    </template>

    <p
      v-if="errorText"
      class="fi-alert fi-alert--error"
      role="alert"
    >
      {{ errorText }}
    </p>

    <template v-if="loaded">
      <div class="fi-summary">
        <b>{{ loaded.manifest.title }}</b>

        <span class="fi-hint">
          версия {{ loaded.manifest.version }}
          <template v-if="loaded.manifest.authors">
            · {{ loaded.manifest.authors }}
          </template>
        </span>
      </div>

      <p
        v-if="loaded.manifest.isProtected"
        class="fi-alert fi-alert--warning"
      >
        Это платный модуль с защитой Foundry. Проверьте, что лицензия разрешает
        вам переносить его содержимое, и не передавайте результат другим.
      </p>

      <p
        v-if="packRows.length === 0"
        class="fi-alert fi-alert--warning"
      >
        В модуле нет паков с содержимым — только код. Код Foundry в VTTG не
        работает, переносить нечего.
      </p>

      <div
        v-else
        class="fi-packs"
      >
        <label
          v-for="row in packRows"
          :key="row.index"
          class="fi-check"
        >
          <input
            v-model="selectedPacks"
            type="checkbox"
            :value="row.index"
            :disabled="isBusy || row.isEmpty"
          >

          <span>
            {{ row.label }}

            <span
              class="fi-hint"
              :class="{ 'fi-hint--error': row.error }"
            >
              {{ row.error ?? (row.contents || 'пусто') }}
            </span>
          </span>
        </label>
      </div>

      <div
        v-if="packRows.length > 0"
        class="fi-form"
      >
        <label class="fi-check">
          <input
            v-model="withScenes"
            type="checkbox"
            :disabled="isBusy || totals.scenes === 0"
          >
          <span>Сцены в этот мир ({{ totals.scenes }})</span>
        </label>

        <label class="fi-check fi-check--nested">
          <input
            v-model="withTokens"
            type="checkbox"
            :disabled="isBusy || !withScenes || totals.tokens === 0"
          >

          <span>
            Фишки на сценах ({{ totals.tokens }})
            <span class="fi-hint">
              их существа появятся в мире; сцены будут по очереди открываться
            </span>
          </span>
        </label>

        <label class="fi-check">
          <input
            v-model="withJournals"
            type="checkbox"
            :disabled="isBusy || totals.journals === 0"
          >
          <span>Журналы и таблицы в этот мир ({{ totals.journals }})</span>
        </label>

        <label
          v-if="webHosts"
          class="fi-check fi-check--nested"
        >
          <input
            v-model="withWebImages"
            type="checkbox"
            :disabled="isBusy || !withJournals"
          >

          <span>
            Скачать картинки из интернета ({{ webImages.length }})
            <span class="fi-hint">
              в модуле есть только ссылки; ваш браузер обратится к {{ webHosts }}
            </span>
          </span>
        </label>

        <label class="fi-check">
          <input
            v-model="withCompendium"
            type="checkbox"
            :disabled="isBusy || totals.compendium === 0"
          >

          <span>
            Компендиум D&amp;D 5e ({{ totals.compendium }})
            <span class="fi-hint">скачается отдельным модулем VTTG</span>
          </span>
        </label>

        <p class="fi-hint">
          Сцены и записи создаются скрытыми от игроков.
        </p>
      </div>
    </template>

    <div
      v-if="isBusy"
      class="fi-progress"
      role="status"
    >
      <span>{{ stageLabel }}</span>

      <div class="fi-progress__track">
        <div
          class="fi-progress__bar"
          :style="{ width: `${Math.round(stageProgress * 100)}%` }"
        />
      </div>
    </div>

    <template v-if="report">
      <div class="fi-alert fi-alert--success">
        Создано: сцен — {{ report.sceneCount }} (этажей над и под первым —
        {{ report.floorCount }}, лестниц и лифтов — {{ report.passageCount }},
        стен — {{ report.wallCount }},
        источников света — {{ report.lightCount }}, маркеров —
        {{ report.pinCount }}, фишек — {{ report.tokenCount }}), существ —
        {{ report.creatureCount }}, записей журнала — {{ report.noteCount }},
        загружено файлов — {{ report.fileCount }}.
      </div>

      <div
        v-if="report.pack"
        class="fi-summary"
      >
        <span>Компендиум собран: {{ packContents }}.</span>

        <a
          class="fi-button fi-button--primary"
          :href="packUrl"
          :download="report.pack.fileName"
        >
          Скачать {{ report.pack.fileName }}
        </a>

        <span class="fi-hint">
          Установите архив: «Модули» → «Из архива», затем включите модуль в мире
          с системой D&amp;D 5e (2024).
        </span>
      </div>

      <p
        v-if="unsupportedText"
        class="fi-alert fi-alert--info"
      >
        Не переносится: {{ unsupportedText }}.
      </p>

      <div
        v-if="report.warnings.length > 0"
        class="fi-alert fi-alert--warning"
      >
        <b>Перенесено не полностью</b>

        <ul class="fi-warnings">
          <li
            v-for="(warning, index) in visibleWarnings"
            :key="index"
          >
            {{ warning }}
          </li>
        </ul>

        <button
          v-if="hiddenWarningCount > 0"
          class="fi-link"
          type="button"
          @click.left.exact.prevent="showAllWarnings"
        >
          Показать ещё {{ hiddenWarningCount }}
        </button>
      </div>
    </template>

    <div
      v-if="packRows.length > 0"
      class="fi-actions"
    >
      <button
        class="fi-button fi-button--primary"
        type="button"
        :disabled="!canImport"
        @click.left.exact.prevent="startImport"
      >
        Перенести
      </button>
    </div>
  </div>
</template>

<style scoped>
  .fi-root {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(560px, 90vw);
    font-size: 14px;
    color: var(--ui-text, #e5e7eb);
  }

  .fi-root p {
    margin: 0;
  }

  .fi-drop {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 18px;
    text-align: center;
    cursor: pointer;
    border: 1px dashed var(--ui-border-accented, #52525b);
    border-radius: 10px;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .fi-drop:hover,
  .fi-drop:focus-within,
  .fi-drop--active {
    background-color: var(--ui-bg-elevated, rgb(255 255 255 / 4%));
    border-color: var(--ui-primary, #3b82f6);
  }

  /* Поле скрыто от глаз, но доступно с клавиатуры */
  .fi-file {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    opacity: 0;
  }

  .fi-folder {
    font-size: 13px;
    color: var(--ui-primary, #3b82f6);
    text-align: center;
    cursor: pointer;
  }

  .fi-folder:hover,
  .fi-folder:focus-within {
    text-decoration: underline;
  }

  .fi-drop__title {
    font-weight: 600;
  }

  .fi-hint {
    font-size: 12px;
    color: var(--ui-text-muted, #a1a1aa);
  }

  .fi-hint--error {
    color: #fca5a5;
  }

  .fi-summary {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    padding: 12px;
    background-color: var(--ui-bg-elevated, rgb(255 255 255 / 4%));
    border-radius: 10px;
  }

  .fi-packs {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 220px;
    overflow-y: auto;
  }

  .fi-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--ui-border, #3f3f46);
  }

  .fi-check {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    cursor: pointer;
  }

  .fi-check--nested {
    margin-left: 22px;
  }

  .fi-alert {
    padding: 8px 10px;
    font-size: 13px;
    overflow-wrap: anywhere;
    border-radius: 8px;
  }

  .fi-alert--error {
    color: #fecaca;
    background-color: rgb(239 68 68 / 15%);
  }

  .fi-alert--warning {
    color: #fde68a;
    background-color: rgb(245 158 11 / 15%);
  }

  .fi-alert--info {
    color: #bfdbfe;
    background-color: rgb(59 130 246 / 15%);
  }

  .fi-alert--success {
    color: #bbf7d0;
    background-color: rgb(34 197 94 / 15%);
  }

  .fi-warnings {
    max-height: 200px;
    padding-left: 18px;
    margin: 6px 0;
    overflow-y: auto;
    list-style: disc;
  }

  .fi-link {
    padding: 0;
    color: inherit;
    text-decoration: underline;
    cursor: pointer;
    background: none;
    border: none;
  }

  .fi-progress {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
  }

  .fi-progress__track {
    height: 6px;
    overflow: hidden;
    background-color: var(--ui-bg-accented, rgb(255 255 255 / 10%));
    border-radius: 999px;
  }

  .fi-progress__bar {
    height: 100%;
    background-color: var(--ui-primary, #3b82f6);
    transition: width 0.15s ease;
  }

  .fi-actions {
    display: flex;
    justify-content: flex-end;
  }

  .fi-button {
    padding: 7px 16px;
    font-weight: 600;
    color: inherit;
    text-decoration: none;
    cursor: pointer;
    background-color: var(--ui-bg-elevated, rgb(255 255 255 / 8%));
    border: none;
    border-radius: 8px;
  }

  .fi-button--primary {
    color: #fff;
    background-color: var(--ui-primary, #3b82f6);
  }

  .fi-button:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
</style>
