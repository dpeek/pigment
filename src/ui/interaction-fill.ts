import { sameColor, type Color } from "../core/color.ts";
import type { ColorTransition, Motion } from "../core/motion.ts";

const hoverAndReleaseMs = 110;
const pressMs = 60;

type InteractionTone = "surface" | "hover" | "pressed" | "accent" | "disabled";
type InteractionFill = {
  tone: InteractionTone;
  target: Color;
  transition?: ColorTransition;
};
const interactive = (tone: InteractionTone) =>
  tone !== "accent" && tone !== "disabled";

/** Each live group owns its fills. Static comparison cells use the painter directly. */
export function createInteractionFills(motion?: Motion) {
  const fills = new Map<string, InteractionFill>();
  return {
    fill(id: string, tone: InteractionTone, target: Color): Color {
      if (!motion) return target;
      const previous = fills.get(id);
      if (!previous) {
        fills.set(id, { tone, target: { ...target } });
        return target;
      }
      if (previous.tone !== tone || !sameColor(previous.target, target)) {
        // Semantic and theme edits take effect in the frame that observes them.
        if (
          previous.tone !== tone &&
          interactive(previous.tone) &&
          interactive(tone) &&
          !motion.reducedMotion
        ) {
          previous.transition ??= motion.color(previous.target);
          previous.transition.to(
            target,
            tone === "pressed" ? pressMs : hoverAndReleaseMs,
          );
        } else {
          previous.transition?.destroy();
          previous.transition = undefined;
        }
        previous.tone = tone;
        previous.target = { ...target };
      }
      return previous.transition?.value ?? target;
    },
    retain(ids: ReadonlySet<string>): void {
      for (const [id, fill] of fills) {
        if (ids.has(id)) continue;
        fill.transition?.destroy();
        fills.delete(id);
      }
    },
    clear(id?: string): void {
      if (id !== undefined) {
        fills.get(id)?.transition?.destroy();
        fills.delete(id);
      } else {
        for (const fill of fills.values()) fill.transition?.destroy();
        fills.clear();
      }
    },
  };
}

export type InteractionFills = ReturnType<typeof createInteractionFills>;
