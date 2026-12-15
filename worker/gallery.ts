import lastLight from "../gallery/last-light.json";
import blueHour from "../gallery/blue-hour.json";
import phaseShift from "../gallery/phase-shift.json";
import eventHorizon from "../gallery/event-horizon.json";
import type { FeaturedBoard } from "../src/board/featured.ts";
import type { BoardScene } from "../src/board/scene.ts";

// Public snapshots contain only artwork. Never embed source board capabilities.
const scenes = {
  "last-light": lastLight,
  "blue-hour": blueHour,
  "phase-shift": phaseShift,
  "event-horizon": eventHorizon,
} satisfies Record<FeaturedBoard["slug"], unknown>;

export function featuredScene(item: FeaturedBoard): BoardScene {
  return scenes[item.slug] as BoardScene;
}
