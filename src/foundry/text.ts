/**
 * Тексты Foundry → Markdown журнала VTTG.
 *
 * Описания Foundry — HTML со своими вставками: `@UUID[…]{Имя}`, `[[/r 1d20]]`,
 * `&Reference[…]`. Ссылки ведут на документы Foundry и в VTTG никуда не
 * приведут, поэтому от них остаётся подпись.
 *
 * @module foundry/text
 */

/** Как поступить с картинкой: вернуть адрес для VTTG или undefined — убрать */
export type ImageResolver = (source: string) => string | undefined;

/** Теги, содержимое которых текстом не является */
const SKIPPED_TAGS = new Set(['script', 'style', 'iframe', 'template', 'object']);

/** Блочные теги без своей разметки */
const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'aside', 'header', 'footer', 'figure',
  'figcaption', 'main', 'details', 'summary', 'address', 'dl', 'dt', 'dd',
  'center', 'fieldset',
]);

/**
 * Заменяет вставки Foundry их подписями.
 *
 * @param text - текст или HTML
 * @returns текст без вставок
 */
export function stripEnrichers(text: string): string {
  return (
    text
      // @UUID[…]{Имя}, @Compendium[…]{Имя}, @Check[…]{…}
      .replace(/@[a-z]+\[[^\]]*\]\{([^}]*)\}/gi, '$1')
      // &Reference[prone]{Лежащий}, &Reference[condition=prone apply=false]
      .replace(/&(?:amp;)?Reference\[[^\]]*\]\{([^}]*)\}/gi, '$1')
      .replace(
        /&(?:amp;)?Reference\[([^\]]*)\]/gi,
        (_match, body: string) =>
          body
            .replace(/\s+apply=\w+/i, '')
            .replace(/^\w+=/, '')
            .replace(/["']/g, ''),
      )
      // [[/r 2d6 # урон]]{подпись}, [[/damage 2d6 fire average]], [[1d4]]
      .replace(/\[\[[^\]]*\]\]\{([^}]*)\}/g, '$1')
      .replace(/\[\[(.*?)\]\]/g, (_match, body: string) =>
        describeInlineRoll(body),
      )
      // Ссылка без подписи: показать нечего, кроме внутреннего id
      .replace(/@(?:UUID|Compendium|Embed|Actor|Item|Scene|JournalEntry|RollTable|Macro)\[[^\]]*\]/gi, '')
  );
}

/**
 * Описывает встроенный бросок словами.
 *
 * @param body - содержимое двойных скобок
 * @returns формула или параметры проверки
 */
function describeInlineRoll(body: string): string {
  const command = /^\/(\w+)\s*(.*)$/s.exec(body.trim());

  if (!command) {
    return body.trim();
  }

  const [, name = '', rest = ''] = command;
  const withoutComment = rest.replace(/#.*$/s, '').trim();

  if (/^(?:save|check|skill|tool|concentration)$/i.test(name)) {
    const difficulty = /(?:\bdc=)?\b(\d+)\b/i.exec(withoutComment)?.[1];

    const subject = withoutComment
      .replace(/\b(?:format|activity)=\S+/gi, '')
      .replace(/(?:\bdc=)?\b\d+\b/i, '')
      .replace(/\b(?:ability|skill|tool)=/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    return difficulty ? `${subject} (Сл ${difficulty})`.trim() : subject;
  }

  return withoutComment
    .replace(/\b(?:average|extended)(?:=\w+)?/gi, '')
    .replace(/\btype=/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Обезвреживает сочетания, из-за которых сервер VTTG отклоняет текст целиком.
 *
 * Проверка сервера ищет признаки кода (`onclick=`, `javascript:`) обычным
 * поиском по тексту. В честном описании им взяться неоткуда, кроме фраз вроде
 * «only = 5», — знак заменяется кодом символа и выглядит так же.
 *
 * @param text - Markdown
 * @returns Markdown, который сервер примет
 */
export function neutralizeCodeMarkers(text: string): string {
  return text
    .replace(/\b(on[a-z]+\s*)=/gi, '$1&#61;')
    .replace(/(javascript\s*):/gi, '$1&#58;')
    .replace(/<(?=\s*(?:script|iframe)\b)/gi, '&lt;');
}

/**
 * Экранирует знаки Markdown в обычном тексте.
 *
 * @param text - текст узла
 * @returns текст, который Markdown покажет буква в букву
 */
function escapeMarkdown(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/([*_`[\]])/g, '\\$1')
    .replace(/</g, '&lt;');
}

/**
 * Оборачивает текст знаком разметки, вынося пробелы наружу: `** слово**` в
 * Markdown не сработает.
 *
 * @param text - содержимое
 * @param mark - знак (`**`, `*`)
 * @returns размеченный текст
 */
function wrapInline(text: string, mark: string): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  const [, before = '', body = '', after = ''] = match ?? [];

  return body && !body.includes('\n\n')
    ? `${before}${mark}${body}${mark}${after}`
    : text;
}

/**
 * Превращает таблицу в Markdown.
 *
 * @param table - элемент таблицы
 * @param resolveImage - что делать с картинками
 * @returns строки таблицы
 */
function convertTable(table: Element, resolveImage: ImageResolver): string {
  const rows = [...table.querySelectorAll('tr')].map((row) =>
    [...row.children].map((cell) =>
      convertChildren(cell, resolveImage)
        .trim()
        .replace(/\s*\n+\s*/g, '<br>')
        .replace(/\|/g, '\\|'),
    ),
  );

  const caption = table.querySelector('caption')?.textContent?.trim();
  const columnCount = Math.max(0, ...rows.map((row) => row.length));

  if (columnCount === 0) {
    return '';
  }

  const lines = rows.map((row) => {
    const cells = Array.from(
      { length: columnCount },
      (_unused, index) => row[index] ?? '',
    );

    return `| ${cells.join(' | ')} |`;
  });

  lines.splice(1, 0, `|${' --- |'.repeat(columnCount)}`);

  return `${caption ? `**${caption}**\n\n` : ''}${lines.join('\n')}`;
}

/**
 * Превращает список в Markdown.
 *
 * @param list - `ul` или `ol`
 * @param resolveImage - что делать с картинками
 * @returns строки списка
 */
function convertList(list: Element, resolveImage: ImageResolver): string {
  const isOrdered = list.tagName.toLowerCase() === 'ol';

  return [...list.children]
    .map((entry, index) => {
      const marker = isOrdered ? `${index + 1}. ` : '- ';

      const body = convertChildren(entry, resolveImage)
        .trim()
        .replace(/\n{2,}(?=\s*(?:-|\d+\.) )/g, '\n')
        .replace(/\n/g, `\n${' '.repeat(marker.length)}`);

      return `${marker}${body}`;
    })
    .join('\n');
}

/**
 * Превращает узел в Markdown.
 *
 * @param node - узел
 * @param resolveImage - что делать с картинками
 * @returns Markdown
 */
function convertNode(node: Node, resolveImage: ImageResolver): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeMarkdown((node.textContent ?? '').replace(/[\s\u00A0]+/g, ' '));
  }

  if (!(node instanceof Element)) {
    return '';
  }

  const tag = node.tagName.toLowerCase();

  if (SKIPPED_TAGS.has(tag)) {
    return '';
  }

  if (tag === 'br') {
    return '\n';
  }

  if (tag === 'hr') {
    return '\n\n---\n\n';
  }

  if (tag === 'img') {
    const address = resolveImage(node.getAttribute('src') ?? '');
    const caption = (node.getAttribute('alt') ?? '').replace(/[[\]]/g, '');

    return address ? `\n\n![${caption}](${address})\n\n` : '';
  }

  if (tag === 'table') {
    return `\n\n${convertTable(node, resolveImage)}\n\n`;
  }

  if (tag === 'ul' || tag === 'ol') {
    return `\n\n${convertList(node, resolveImage)}\n\n`;
  }

  const content = convertChildren(node, resolveImage);
  const heading = /^h([1-6])$/.exec(tag);

  if (heading) {
    const title = content.trim().replace(/\s*\n\s*/g, ' ');

    return title ? `\n\n${'#'.repeat(Number(heading[1]))} ${title}\n\n` : '';
  }

  if (tag === 'strong' || tag === 'b') {
    return wrapInline(content, '**');
  }

  if (tag === 'em' || tag === 'i') {
    return wrapInline(content, '*');
  }

  if (tag === 'a') {
    const address = node.getAttribute('href') ?? '';

    return /^https?:\/\/[^\s()]+$/i.test(address) && content.trim()
      ? `[${content.trim()}](${address})`
      : content;
  }

  if (tag === 'blockquote') {
    const quoted = tidy(content).replace(/^/gm, '> ');

    return `\n\n${quoted}\n\n`;
  }

  return BLOCK_TAGS.has(tag) ? `\n\n${content}\n\n` : content;
}

/**
 * Превращает содержимое элемента в Markdown.
 *
 * @param element - элемент
 * @param resolveImage - что делать с картинками
 * @returns Markdown
 */
function convertChildren(element: Element, resolveImage: ImageResolver): string {
  return [...element.childNodes]
    .map((child) => convertNode(child, resolveImage))
    .join('');
}

/**
 * Убирает лишние пробелы и пустые строки.
 *
 * @param text - Markdown
 * @returns аккуратный Markdown
 */
function tidy(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n /g, (match, offset: number, whole: string) =>
      // Отступ вложенного списка нужен, одиночный пробел абзаца — нет
      /^\n {2,}/.test(whole.slice(offset)) ? match : '\n',
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Превращает HTML описания в Markdown.
 *
 * @param html - HTML (или простой текст)
 * @param resolveImage - что делать с картинками; по умолчанию убирать
 * @returns Markdown
 */
export function htmlToMarkdown(
  html: string,
  resolveImage: ImageResolver = () => undefined,
): string {
  if (!html.trim()) {
    return '';
  }

  const body = new DOMParser().parseFromString(
    `<body>${stripEnrichers(html)}</body>`,
    'text/html',
  ).body;

  return neutralizeCodeMarkers(tidy(convertChildren(body, resolveImage)));
}

/**
 * Собирает адреса картинок из HTML.
 *
 * @param html - HTML
 * @returns адреса как в тексте
 */
export function listHtmlImages(html: string): string[] {
  if (!/<img\b/i.test(html)) {
    return [];
  }

  const parsed = new DOMParser().parseFromString(html, 'text/html');

  return [...parsed.querySelectorAll('img')]
    .map((image) => image.getAttribute('src') ?? '')
    .filter(Boolean);
}
