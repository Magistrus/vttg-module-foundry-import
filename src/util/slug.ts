/**
 * Имена файлов и ключи латиницей.
 *
 * @module util/slug
 */

/** Побуквенная замена кириллицы: путь мира VTTG обязан быть ASCII */
const TRANSLITERATION: Readonly<Record<string, string>> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/**
 * Превращает название в ключ латиницей.
 *
 * @param text - название
 * @param maxLength - предельная длина
 * @returns ключ из `a-z0-9-` или '' — если букв и цифр не нашлось
 */
export function slugify(text: string, maxLength = 60): string {
  return text
    .toLowerCase()
    .replace(/[а-яё]/g, (letter) => TRANSLITERATION[letter] ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036F'’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, maxLength)
    .replace(/^-+|-+$/g, '');
}

/**
 * Выдаёт ключ, которого ещё не было, и запоминает его.
 *
 * @param base - желаемый ключ
 * @param taken - занятые ключи; пополняется
 * @returns `base`, а при совпадении — `base-2`, `base-3`…
 */
export function claimUnique(base: string, taken: Set<string>): string {
  let candidate = base;

  for (let attempt = 2; taken.has(candidate); attempt++) {
    candidate = `${base}-${attempt}`;
  }

  taken.add(candidate);

  return candidate;
}
