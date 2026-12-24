/**
 * Журналы и таблицы Foundry → записи журнала VTTG.
 *
 * @module convert/journal
 */

import type { ImageResolver } from '@/foundry/text';
import type { VttgPageInput } from '@/types/vttg';
import type { JsonRecord } from '@/util/json';

import { isWebReference } from '@/foundry/assetPath';
import {
  htmlToMarkdown,
  listHtmlImages,
  neutralizeCodeMarkers,
  stripEnrichers,
} from '@/foundry/text';
import { pickList, pickNumber, pickString } from '@/util/json';

/** Вид текста страницы Foundry «Markdown»; 1 — HTML */
const MARKDOWN_FORMAT = 2;

/** Сколько страниц без картинки называть в отчёте */
const LISTED_PAGES = 3;

/**
 * Снимает кодирование адреса, чтобы не закодировать его дважды.
 *
 * @param address - адрес
 * @returns адрес с обычными буквами
 */
function decodeSafely(address: string): string {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}

/** Запись журнала, готовая к созданию */
export interface ConvertedNote {
  /** Id документа Foundry — по нему находят запись маркеры сцен */
  sourceId: string;
  /** Название */
  title: string;
  /** Страницы */
  pages: VttgPageInput[];
  /** Id страниц Foundry в том же порядке; '' — страницы без id */
  pageSourceIds: string[];
  /** Что перенеслось не полностью */
  warnings: string[];
}

/**
 * Упорядочивает документы так, как их показывает Foundry.
 *
 * @param entries - документы с полем `sort`
 * @returns новый список
 */
function sortDocuments(entries: readonly unknown[]): unknown[] {
  return [...entries].sort(
    (left, right) =>
      (pickNumber(left, 'sort') ?? 0) - (pickNumber(right, 'sort') ?? 0),
  );
}

/**
 * Перечисляет ссылки на картинки журнала.
 *
 * @param data - документ журнала
 * @returns ссылки Foundry
 */
export function listJournalImages(data: JsonRecord): string[] {
  const pageImages = pickList(data, 'pages').flatMap((page) => [
    pickString(page, 'type') === 'image' ? pickString(page, 'src') : '',
    ...listHtmlImages(pickString(page, 'text.content')),
    ...[
      ...pickString(page, 'text.markdown').matchAll(/!\[[^\]]*\]\(([^)\s]+)/g),
    ].map((match) => match[1] ?? ''),
  ]);

  return [
    pickString(data, 'img'),
    ...listHtmlImages(pickString(data, 'content')),
    ...pageImages,
  ].filter(Boolean);
}

/**
 * Превращает текст страницы.
 *
 * @param page - страница Foundry
 * @param resolveImage - что делать с картинками
 * @returns Markdown
 */
function convertPageText(page: unknown, resolveImage: ImageResolver): string {
  const markdown = pickString(page, 'text.markdown');

  if (pickNumber(page, 'text.format') === MARKDOWN_FORMAT && markdown) {
    return neutralizeCodeMarkers(
      stripEnrichers(markdown).replace(
        /!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g,
        (_match, caption: string, source: string) => {
          const address = resolveImage(source);

          return address ? `![${caption}](${address})` : '';
        },
      ),
    );
  }

  return htmlToMarkdown(pickString(page, 'text.content'), resolveImage);
}

/**
 * Превращает журнал.
 *
 * @param data - документ журнала
 * @param resolveImage - адрес загруженной картинки по ссылке Foundry
 * @returns запись; без страниц — журнал был пуст
 */
export function convertJournal(
  data: JsonRecord,
  resolveImage: ImageResolver,
): ConvertedNote {
  const title = pickString(data, 'name') || 'Запись без названия';
  const pages: VttgPageInput[] = [];
  const pageSourceIds: string[] = [];
  const warnings: string[] = [];
  const missingImages: string[] = [];

  /**
   * Добавляет страницу, если в ней что-то есть.
   *
   * @param pageTitle - название
   * @param content - Markdown
   * @param images - картинки под текстом
   * @param sourceId - id страницы Foundry
   */
  function addPage(
    pageTitle: string,
    content: string,
    images: string[],
    sourceId = '',
  ): void {
    if (content || images.length > 0) {
      pages.push({ title: pageTitle, content, images, isHidden: false });
      pageSourceIds.push(sourceId);
    }
  }

  // До версии 10 у журнала был один текст и одна картинка вместо страниц.
  const legacyImage = resolveImage(pickString(data, 'img'));

  addPage(
    title,
    htmlToMarkdown(pickString(data, 'content'), resolveImage),
    legacyImage ? [legacyImage] : [],
  );

  for (const page of sortDocuments(pickList(data, 'pages'))) {
    const pageTitle = pickString(page, 'name') || title;
    const kind = pickString(page, 'type') || 'text';
    const pageId = pickString(page, '_id');

    if (kind === 'image') {
      const source = pickString(page, 'src').trim();
      const image = resolveImage(source);
      const caption = htmlToMarkdown(pickString(page, 'image.caption'));
      const isWebImage = !image && isWebReference(source);

      if (!image && !isWebImage) {
        missingImages.push(`«${pageTitle}»`);
      }

      // Чужой сайт сами не открываем: мастеру остаётся ссылка
      addPage(
        pageTitle,
        isWebImage
          ? [caption, `[Открыть картинку](<${encodeURI(decodeSafely(source))}>)`]
              .filter(Boolean)
              .join('\n\n')
          : caption,
        image ? [image] : [],
        pageId,
      );

      continue;
    }

    if (kind === 'video' || kind === 'pdf') {
      warnings.push(`страница «${pageTitle}»: ${kind} не переносится`);

      continue;
    }

    addPage(pageTitle, convertPageText(page, resolveImage), [], pageId);
  }

  if (missingImages.length > 0) {
    warnings.push(
      `картинок нет в модуле: ${missingImages.length} — страницы ${missingImages.slice(0, LISTED_PAGES).join(', ')}${missingImages.length > LISTED_PAGES ? '…' : ''}`,
    );
  }

  return {
    sourceId: pickString(data, '_id'),
    title,
    pages,
    pageSourceIds,
    warnings,
  };
}

/**
 * Превращает таблицу бросков в страницу журнала.
 *
 * @param data - документ таблицы
 * @param resolveImage - что делать с картинками описания
 * @returns страница с таблицей
 */
export function convertRollTable(
  data: JsonRecord,
  resolveImage: ImageResolver,
): VttgPageInput {
  const results = [...pickList(data, 'results')].sort(
    (left, right) =>
      (Number(pickList(left, 'range')[0]) || 0)
      - (Number(pickList(right, 'range')[0]) || 0),
  );

  const rows = results.map((result) => {
    const [from, to] = pickList(result, 'range').map(Number);
    const range = to !== undefined && to !== from ? `${from}–${to}` : `${from}`;

    // С версии 13 название и текст строки — разные поля.
    const text = [
      pickString(result, 'name'),
      htmlToMarkdown(pickString(result, 'description', 'text')),
    ]
      .filter(Boolean)
      .join(': ')
      .replace(/\s*\n+\s*/g, '<br>')
      .replace(/\|/g, '\\|');

    return `| ${range} | ${text} |`;
  });

  const formula = pickString(data, 'formula').replace(/d(?=\d)/gi, 'к');

  return {
    title: pickString(data, 'name') || 'Таблица без названия',
    content: [
      htmlToMarkdown(pickString(data, 'description'), resolveImage),
      [`| ${formula || 'Бросок'} | Результат |`, '| --- | --- |', ...rows].join(
        '\n',
      ),
    ]
      .filter(Boolean)
      .join('\n\n'),
    images: [],
    isHidden: false,
  };
}
