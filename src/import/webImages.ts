/**
 * Скачивание картинок, на которые модуль Foundry только ссылается.
 *
 * Адреса пишет автор чужого модуля, поэтому им не доверяем: запрос уходит лишь
 * по `https` на обычный сайт, без куки и без адреса страницы, а ответ
 * принимается, только если это по содержимому картинка разумного размера.
 *
 * @module import/webImages
 */

/** Предел одной картинки, байты */
export const MAX_WEB_IMAGE_BYTES = 30 * 1024 * 1024;

/** Сколько ждать одну картинку, мс */
const REQUEST_TIMEOUT = 30_000;

/** Пауза перед повтором, мс */
const RETRY_DELAY = 1_500;

/** Ответы, после которых стоит попробовать ещё раз */
const RETRY_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Имена, которые ведут не в интернет, а в домашнюю сеть */
const LOCAL_HOST_PATTERN = /(?:^|\.)(?:localhost|local|lan|home|internal|intranet|arpa)$/i;

/** Ссылка на файл репозитория: `/автор/проект/raw/ветка/путь` */
const GITHUB_FILE_PATTERN = /^(\/[^/]+\/[^/]+)\/(?:raw|blob)\//;

/** Скачанная картинка */
export interface WebImage {
  /** Содержимое */
  data: Uint8Array<ArrayBuffer>;
  /** Расширение по содержимому */
  extension: string;
}

/** Функция запроса; в тестах подменяется */
export type WebFetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Сбой, при котором виноват сайт или связь, а не сама картинка */
export class ConnectionError extends Error {}

/**
 * Проверяет адрес.
 *
 * @param reference - ссылка из документа
 * @returns адрес или undefined, если ходить по нему нельзя
 */
export function parseWebAddress(reference: string): URL | undefined {
  let address: URL;

  try {
    address = new URL(reference.trim());
  } catch {
    return undefined;
  }

  // Сам github.com скачивать файлы другим сайтам не даёт, а тут лежат они же
  if (
    address.hostname === 'github.com'
    && GITHUB_FILE_PATTERN.test(address.pathname)
  ) {
    address.pathname = address.pathname.replace(GITHUB_FILE_PATTERN, '$1/');
    address.hostname = 'raw.githubusercontent.com';
  }

  const host = address.hostname;

  const isPublicName =
    host.includes('.')
    && !LOCAL_HOST_PATTERN.test(host)
    // Адреса цифрами: картинкам модулей они не нужны, а ведут часто домой
    && !/^[\d.]+$/.test(host);

  return address.protocol === 'https:'
    && address.username === ''
    && address.password === ''
    && isPublicName
    ? address
    : undefined;
}

/**
 * Определяет вид картинки по первым байтам: заголовкам сайта верить нельзя.
 *
 * @param data - содержимое
 * @returns расширение или undefined, если это не картинка для VTTG
 */
export function detectImageExtension(data: Uint8Array): string | undefined {
  const head = String.fromCharCode(...data.subarray(0, 12));

  if (head.startsWith('\x89PNG\r\n\x1a\n')) {
    return 'png';
  }

  if (head.startsWith('\xff\xd8\xff')) {
    return 'jpg';
  }

  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) {
    return 'gif';
  }

  return head.startsWith('RIFF') && head.slice(8) === 'WEBP'
    ? 'webp'
    : undefined;
}

/**
 * Читает ответ, обрывая его на пределе размера.
 *
 * @param response - ответ сайта
 * @returns содержимое
 * @throws Error если картинка слишком большая
 */
async function readLimited(
  response: Response,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;

  while (reader) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    size += value.length;

    if (size > MAX_WEB_IMAGE_BYTES) {
      await reader.cancel();

      throw new Error('картинка больше 30 МБ');
    }

    parts.push(value);
  }

  const result = new Uint8Array(size);
  let offset = 0;

  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }

  return result;
}

/**
 * Делает один запрос.
 *
 * @param address - адрес
 * @param fetcher - функция запроса
 * @returns картинка
 * @throws ConnectionError если сайт не ответил; Error если ответ не годится
 */
async function requestImage(
  address: URL,
  fetcher: WebFetcher,
): Promise<WebImage> {
  let response: Response;
  let data: Uint8Array<ArrayBuffer>;

  try {
    response = await fetcher(address.href, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
  } catch {
    // Браузер не различает обрыв связи и запрет сайта
    throw new ConnectionError('сайт не ответил или запрещает скачивание');
  }

  if (!response.ok) {
    const reason = `сайт ответил ${response.status}`;

    throw RETRY_STATUSES.has(response.status)
      ? new ConnectionError(reason)
      : new Error(reason);
  }

  // Сайт мог переслать запрос туда, куда сами мы бы не пошли
  if (response.url && !parseWebAddress(response.url)) {
    throw new Error('сайт переслал на недопустимый адрес');
  }

  try {
    data = await readLimited(response);
  } catch (error) {
    throw error instanceof DOMException || error instanceof TypeError
      ? new ConnectionError('связь оборвалась')
      : error;
  }

  const extension = detectImageExtension(data);

  if (!extension) {
    throw new Error('по ссылке не картинка');
  }

  return { data, extension };
}

/**
 * Скачивает картинку; сбой связи пробует ещё раз.
 *
 * @param address - проверенный адрес
 * @param fetcher - функция запроса
 * @param retryDelay - пауза перед повтором, мс
 * @returns картинка
 * @throws ConnectionError если сайт не ответил; Error если ответ не годится
 */
export async function downloadImage(
  address: URL,
  fetcher: WebFetcher = (url, init) => fetch(url, init),
  retryDelay = RETRY_DELAY,
): Promise<WebImage> {
  try {
    return await requestImage(address, fetcher);
  } catch (error) {
    if (!(error instanceof ConnectionError)) {
      throw error;
    }
  }

  await new Promise((resolve) => setTimeout(resolve, retryDelay));

  return requestImage(address, fetcher);
}
