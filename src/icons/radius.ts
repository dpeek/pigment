import { circle, cubic, line, move, strokeIcon } from "./path-helpers.ts";

/**
 * Long counterclockwise radius arc, split into four equal cubic segments.
 * Its rounded endpoint coordinates imply center (12.00093801442071, 12.00093801442071),
 * not exactly (12, 12). The original endpoints and tangents are retained; the
 * radial approximation error stays below 0.0028 local units for radius 10.
 */
export const cornerRadiusGraphic = strokeIcon(
  [
    move(20.34, 17.52),
    cubic(
      23.1739340334402,
      13.2380492573467,
      22.3042682074783,
      7.50564367464407,
      18.3278483492737,
      4.25689478011924,
    ),
    cubic(
      14.3514284910691,
      1.00814588559442,
      8.56072989885307,
      1.2990105062574,
      4.92987020255524,
      4.92987020255523,
    ),
    cubic(
      1.2990105062574,
      8.56072989885307,
      1.00814588559442,
      14.3514284910691,
      4.25689478011924,
      18.3278483492737,
    ),
    cubic(
      7.50564367464406,
      22.3042682074783,
      13.2380492573467,
      23.1739340334402,
      17.52,
      20.34,
    ),
  ],
  circle(19, 19, 2),
  [move(13.41, 13.41), line(17.59, 17.59)],
  circle(12, 12, 2),
);
