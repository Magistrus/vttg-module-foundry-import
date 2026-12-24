import { describe, expect, it, vi } from 'vitest';

import { downloadImage, parseWebAddress } from './webImages';

const ADDRESS = new URL('https://example.com/a.webp');
const WEBP = new TextEncoder().encode('RIFF1234WEBPdata');

describe('parseWebAddress', () => {
  it.each([
    'http://example.com/a.png', 'https://localhost/a.png',
    'https://192.168.0.1/a.png', 'https://2130706433/a.png',
    'https://[::1]/a.png', 'https://router.local/a.png',
    'https://user:pass@example.com/a.png', 'data:image/png;base64,AA', 'мусор',
  ])('не пускает %s', (reference) => {
    expect(parseWebAddress(reference)).toBeUndefined();
  });

  it('берёт файлы GitHub там, где их отдают браузеру', () => {
    expect(
      parseWebAddress('https://github.com/a/b/raw/main/c/d.png')?.href,
    ).toBe('https://raw.githubusercontent.com/a/b/main/c/d.png');
  });

  it('пускает обычный сайт', () => {
    expect(parseWebAddress(' https://example.com/a b.png ')?.href).toBe(
      'https://example.com/a%20b.png',
    );
  });
});

describe('downloadImage', () => {
  it('не шлёт куки и адрес страницы, вид берёт из содержимого', async () => {
    const fetcher = vi.fn(async () => new Response(WEBP));
    const image = await downloadImage(ADDRESS, fetcher);

    expect(image.extension).toBe('webp');

    expect(fetcher).toHaveBeenCalledWith(
      ADDRESS.href,
      expect.objectContaining({
        credentials: 'omit', referrerPolicy: 'no-referrer',
      }),
    );
  });

  it('отвергает страницу вместо картинки', async () => {
    await expect(
      downloadImage(ADDRESS, async () => new Response('<html>')),
    ).rejects.toThrow('не картинка');
  });

  it('повторяет после сбоя сайта, но не после 404', async () => {
    const flaky = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response(WEBP));

    await downloadImage(ADDRESS, flaky, 0);
    expect(flaky).toHaveBeenCalledTimes(2);

    const missing = vi.fn(async () => new Response('', { status: 404 }));

    await expect(downloadImage(ADDRESS, missing, 0)).rejects.toThrow('404');
    expect(missing).toHaveBeenCalledTimes(1);
  });
});
