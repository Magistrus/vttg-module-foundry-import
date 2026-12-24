<script setup lang="ts">
  /**
   * Кнопка модуля в левом тулбаре сцены; видна только мастеру.
   *
   * Иконки хоста и его Tailwind модулю недоступны — отсюда свой CSS и SVG.
   */

  const props = withDefaults(
    defineProps<{
      /** Мастер ли пользователь (приходит из слота) */
      isAdmin?: boolean;
    }>(),
    { isAdmin: false },
  );

  const emit = defineEmits<{
    /** Кнопка нажата */
    open: [];
  }>();

  /** Обрабатывает клик. */
  function handleClick(): void {
    emit('open');
  }
</script>

<template>
  <button
    v-if="props.isAdmin"
    class="fi-toolbar-button"
    type="button"
    title="Импорт из Foundry VTT"
    @click.left.exact.prevent="handleClick"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
      <path d="M12 8v7" />
      <path d="m9 12 3 3 3-3" />
    </svg>
  </button>
</template>

<style scoped>
  .fi-toolbar-button {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    color: var(--ui-text-muted, #a1a1aa);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 8px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .fi-toolbar-button:hover {
    color: var(--ui-text, #e5e7eb);
    background-color: var(--ui-bg-elevated, rgb(255 255 255 / 8%));
  }

  .fi-toolbar-button svg {
    width: 20px;
    height: 20px;
  }
</style>
