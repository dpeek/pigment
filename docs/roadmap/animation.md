# Animation and motion

## 1. Put motion on a shared frame clock

Sample all active motion at the same display timestamp and request another frame while a track is moving. Let deferred work such as a tooltip reveal register its next wake-up, so a stationary pointer still opens the tooltip and an idle screen can sleep.

## 2. Make transitions interruptible

Give opacity, transforms, and colors typed interpolation rules, then start a replacement transition from the value currently on screen. Let each transition specify a reduced-motion alternative, such as a short fade or an immediate change, that preserves the same focus destination.

## 3. Carry a gesture into a spring

Take release velocity from recent pointer samples and hand the current position and velocity to a spring or deceleration curve. A user should be able to drag a sheet, fling it toward a detent, and catch it again mid-flight at the point under their finger.

## 4. Animate between layouts

Match elements by identity across two layouts and animate from their old screen bounds to their new ones. Use the sampled transform for painting and picking so a card expanding into a detail view can be tapped at its visible position mid-transition.

## 5. Choreograph and scrub a sequence

Compose tracks in parallel or in sequence and give the timeline a seekable clock. Bind it to gesture progress for an interactive back swipe, and let the editor scrub that same timeline to inspect the exact frame where two surfaces cross.
