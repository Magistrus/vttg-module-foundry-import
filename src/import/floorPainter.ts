/**
 * Сборка картинки этажа из фона и тайлов в браузере.
 *
 * @module import/floorPainter
 */

import type { FloorTile, ScenePoint } from '@/convert/levelsModule';

import { traceContours } from '@/convert/traceContours';

/** Качество WebP: на планах потерь не видно */
const IMAGE_QUALITY = 0.92;

/** Сколько клеток маски приходится на клетку сцены */
const MASK_CELLS_PER_GRID = 5;

/** Наибольшая сторона маски */
const MAX_MASK_SIDE = 600;

/** Непрозрачность (0–255), с которой картинка считается полом */
const FLOOR_OPACITY = 128;

/** Слой с содержимым файла; координаты — пиксели холста */
export interface PaintLayer extends FloorTile {
  /** Содержимое картинки */
  data: Uint8Array<ArrayBuffer>;
}

/** Размер в пикселях */
export interface ImageSize {
  /** Ширина */
  width: number;
  /** Высота */
  height: number;
}

/** Готовая картинка этажа */
export interface PaintedFloor {
  /** WebP */
  data: Uint8Array<ArrayBuffer>;
  /** Контуры пола; пусто — картинка закрывает всю сцену */
  contours: ScenePoint[][];
}

/** Рисует этажи; в тестах подменяется */
export interface FloorPainter {
  /** Узнаёт размер картинки */
  measure: (data: Uint8Array<ArrayBuffer>) => Promise<ImageSize>;
  /** Складывает слои в одну картинку */
  paint: (
    size: ImageSize,
    layers: readonly PaintLayer[],
    cellSize: number,
  ) => Promise<PaintedFloor>;
}

/**
 * Создаёт холст.
 *
 * @param width - ширина
 * @param height - высота
 * @returns холст и его контекст
 */
function createCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');

  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d');

  if (!context) {
    throw new Error('браузер не дал холст для картинки этажа');
  }

  return { canvas, context };
}

/**
 * Рисует слой.
 *
 * @param context - холст
 * @param layer - слой
 * @param bitmap - его картинка
 * @param alpha - непрозрачность
 */
function drawLayer(
  context: CanvasRenderingContext2D,
  layer: PaintLayer,
  bitmap: ImageBitmap,
  alpha: number,
): void {
  context.save();
  context.globalAlpha = alpha;
  context.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
  context.rotate((layer.rotation * Math.PI) / 180);
  context.scale(layer.isMirroredX ? -1 : 1, layer.isMirroredY ? -1 : 1);

  context.drawImage(
    bitmap,
    -layer.width / 2,
    -layer.height / 2,
    layer.width,
    layer.height,
  );

  context.restore();
}

/**
 * Обводит нарисованное.
 *
 * @param mask - холст маски
 * @param size - размер сцены
 * @param minimumArea - наименьшая площадь куска, клетки маски
 * @returns контуры в пикселях сцены; пусто — закрашено всё или ничего
 */
function traceMask(
  mask: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D },
  size: ImageSize,
  minimumArea: number,
): ScenePoint[][] {
  const { width, height } = mask.canvas;
  const pixels = mask.context.getImageData(0, 0, width, height).data;

  const cells = Array.from(
    { length: width * height },
    (_entry, index) => (pixels[index * 4 + 3] ?? 0) >= FLOOR_OPACITY,
  );

  return cells.every(Boolean)
    ? []
    : traceContours(cells, width, minimumArea).map((contour) =>
        contour.map((point) => ({
          x: Math.round((point.x / width) * size.width),
          y: Math.round((point.y / height) * size.height),
        })),
      );
}

/** Рисует холстом браузера */
export const browserPainter: FloorPainter = {
  measure: async (data) => {
    const bitmap = await createImageBitmap(new Blob([data]));
    const size = { width: bitmap.width, height: bitmap.height };

    bitmap.close();

    return size;
  },

  paint: async (size, layers, cellSize) => {
    const picture = createCanvas(size.width, size.height);

    const maskScale = Math.min(
      MASK_CELLS_PER_GRID / cellSize,
      MAX_MASK_SIDE / Math.max(size.width, size.height),
    );

    const mask = createCanvas(
      Math.max(1, Math.round(size.width * maskScale)),
      Math.max(1, Math.round(size.height * maskScale)),
    );

    mask.context.imageSmoothingQuality = 'high';

    mask.context.scale(
      mask.canvas.width / size.width,
      mask.canvas.height / size.height,
    );

    for (const layer of layers) {
      const bitmap = await createImageBitmap(new Blob([layer.data]));

      drawLayer(picture.context, layer, bitmap, layer.alpha);
      // Полупрозрачный мост — всё равно пол
      drawLayer(mask.context, layer, bitmap, 1);
      bitmap.close();
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      picture.canvas.toBlob(resolve, 'image/webp', IMAGE_QUALITY),
    );

    if (!blob) {
      throw new Error('картинка этажа не собралась');
    }

    return {
      data: new Uint8Array(await blob.arrayBuffer()),
      contours: traceMask(mask, size, (cellSize * maskScale) ** 2),
    };
  },
};
