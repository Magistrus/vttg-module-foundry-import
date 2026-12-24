/**
 * Обводка картинки этажа: где она есть, там пол.
 *
 * @module convert/traceContours
 */

import type { ScenePoint } from './levelsModule';

/** Предел вершин одного контура в VTTG */
const MAX_CONTOUR_POINTS = 1024;

/** Насколько срезать лесенку краёв, клетки маски */
const SMOOTHING = 0.75;

/** Отрезок границы: из угла в угол, закрашенная клетка справа */
interface Edge {
  /** Начало */
  from: ScenePoint;
  /** Конец */
  to: ScenePoint;
}

/**
 * Обводит закрашенные клетки маски. Дыры отдаются такими же контурами: VTTG
 * считает пол по правилу чётности.
 *
 * @param mask - клетки построчно
 * @param columns - клеток в строке
 * @param minimumArea - контуры меньше этой площади (в клетках) — мусор
 * @returns контуры в клетках маски; пусто — закрашенного нет
 */
export function traceContours(
  mask: readonly boolean[],
  columns: number,
  minimumArea: number,
): ScenePoint[][] {
  const rows = Math.ceil(mask.length / columns);
  const edges = new Map<string, Edge[]>();

  /** Закрашена ли клетка; за краем — нет. */
  const isFilled = (column: number, row: number): boolean =>
    column >= 0
    && column < columns
    && row >= 0
    && row < rows
    && mask[row * columns + column] === true;

  /** Добавляет отрезок границы. */
  const addEdge = (
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
  ): void => {
    const key = `${fromX},${fromY}`;
    const list = edges.get(key) ?? [];

    list.push({ from: { x: fromX, y: fromY }, to: { x: toX, y: toY } });
    edges.set(key, list);
  };

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (!isFilled(column, row)) {
        continue;
      }

      if (!isFilled(column, row - 1)) {
        addEdge(column, row, column + 1, row);
      }

      if (!isFilled(column + 1, row)) {
        addEdge(column + 1, row, column + 1, row + 1);
      }

      if (!isFilled(column, row + 1)) {
        addEdge(column + 1, row + 1, column, row + 1);
      }

      if (!isFilled(column - 1, row)) {
        addEdge(column, row + 1, column, row);
      }
    }
  }

  const contours: ScenePoint[][] = [];

  for (const list of edges.values()) {
    while (list.length > 0) {
      const contour = walkContour(edges, list);

      if (Math.abs(measureArea(contour)) >= minimumArea) {
        contours.push(simplify(contour));
      }
    }
  }

  return contours.filter((contour) => contour.length >= 3);
}

/**
 * Проходит один контур, забирая его отрезки.
 *
 * @param edges - отрезки по начальной точке; расходуются
 * @param start - отрезки первой точки
 * @returns вершины на поворотах
 */
function walkContour(
  edges: ReadonlyMap<string, Edge[]>,
  start: Edge[],
): ScenePoint[] {
  const points: ScenePoint[] = [];
  let edge = start.shift();

  while (edge) {
    const { from, to } = edge;
    const previous = points.at(-1);
    const beforePrevious = points.at(-2);

    // Точка на прямой не нужна
    if (
      previous
      && beforePrevious
      && isStraight(beforePrevious, previous, from)
    ) {
      points.pop();
    }

    points.push(from);

    const next = edges.get(`${to.x},${to.y}`) ?? [];

    // Две клетки касаются углом: поворот направо не склеивает их в одну
    const rightTurn = next.findIndex(
      (entry) =>
        entry.to.x - to.x === -(to.y - from.y)
        && entry.to.y - to.y === to.x - from.x,
    );

    edge = next.splice(Math.max(0, rightTurn), 1)[0];
  }

  return points;
}

/**
 * Лежат ли три точки на одной прямой.
 *
 * @param first - первая
 * @param middle - средняя
 * @param last - последняя
 * @returns true, если средняя лишняя
 */
function isStraight(
  first: ScenePoint,
  middle: ScenePoint,
  last: ScenePoint,
): boolean {
  return (
    (middle.x - first.x) * (last.y - first.y)
    === (middle.y - first.y) * (last.x - first.x)
  );
}

/**
 * Считает площадь многоугольника со знаком обхода.
 *
 * @param points - вершины
 * @returns площадь
 */
function measureArea(points: readonly ScenePoint[]): number {
  return (
    points.reduce((sum, point, index) => {
      const next = points[(index + 1) % points.length] ?? point;

      return sum + point.x * next.y - next.x * point.y;
    }, 0) / 2
  );
}

/**
 * Упрощает контур, пока он не уложится в предел VTTG.
 *
 * @param points - вершины
 * @returns меньше вершин той же формы
 */
function simplify(points: ScenePoint[]): ScenePoint[] {
  let tolerance = SMOOTHING;
  let result = simplifyLoop(points, tolerance);

  while (result.length > MAX_CONTOUR_POINTS) {
    tolerance *= 2;
    result = simplifyLoop(points, tolerance);
  }

  return result;
}

/**
 * Упрощает замкнутый контур: делит его на две дуги по самой дальней точке.
 *
 * @param points - вершины
 * @param tolerance - допустимое отклонение
 * @returns вершины без лишних
 */
function simplifyLoop(points: ScenePoint[], tolerance: number): ScenePoint[] {
  const [start] = points;

  if (!start || points.length <= 4) {
    return points;
  }

  let farthest = 0;
  let distance = 0;

  for (const [index, point] of points.entries()) {
    const current = Math.hypot(point.x - start.x, point.y - start.y);

    if (current > distance) {
      distance = current;
      farthest = index;
    }
  }

  return [
    ...simplifyArc(points.slice(0, farthest + 1), tolerance).slice(0, -1),
    ...simplifyArc([...points.slice(farthest), start], tolerance).slice(0, -1),
  ];
}

/**
 * Упрощает дугу: выбрасывает точки, отстоящие от хорды меньше допуска.
 *
 * @param points - вершины дуги
 * @param tolerance - допустимое отклонение
 * @returns вершины с обоими концами
 */
function simplifyArc(points: ScenePoint[], tolerance: number): ScenePoint[] {
  const first = points[0];
  const last = points.at(-1);

  if (!first || !last || points.length < 3) {
    return points;
  }

  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  let split = 0;
  let deviation = 0;

  for (const [index, point] of points.entries()) {
    const current = chord === 0
      ? Math.hypot(point.x - first.x, point.y - first.y)
      : Math.abs(
          (last.x - first.x) * (first.y - point.y)
            - (first.x - point.x) * (last.y - first.y),
        ) / chord;

    if (current > deviation) {
      deviation = current;
      split = index;
    }
  }

  return deviation <= tolerance
    ? [first, last]
    : [
        ...simplifyArc(points.slice(0, split + 1), tolerance).slice(0, -1),
        ...simplifyArc(points.slice(split), tolerance),
      ];
}
