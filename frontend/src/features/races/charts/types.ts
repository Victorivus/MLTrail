import type { FieldPoint } from "../lib/field";
import type { ChartScale } from "../search";

/** A line drawn over the field bands: a compared runner, the objective or a prediction. */
export interface ChartLine {
  key: string;
  label: string;
  kind: "runner" | "objective" | "prediction";
  /** Palette / dash slot for runners. */
  index?: number;
  /** [km, elapsed seconds] points; null where there's no time. */
  data: [number, number | null][];
}

export interface BandsChartProps {
  field: FieldPoint[];
  lines: ChartLine[];
  scale: ChartScale;
  ariaLabel: string;
  height?: number;
}
