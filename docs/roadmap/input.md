# Input

## 1. Hit testing and pointer capture

Route pointer events through the same transforms, clips and stacking order used to paint the scene. Deliver a captured drag to its owner outside the original bounds and release it cleanly if the device disconnects or the target disappears.

## 2. Gesture recognition and arbitration

Give tap, hold, pan and pinch recognizers a shared stream of pointer samples and explicit rules for claiming, sharing or yielding a gesture. A row inside a scrolling list can show its pressed appearance on touch-down and cancel activation once scrolling wins.

## 3. Keyboard commands and shortcuts

Resolve a shortcut against the focused control, its enclosing surface and then the workspace. Use the same command description for invocation and shortcut hints, and let an active text composition finish before interpreting its keys as editor commands.

## 4. Scrolling across nested surfaces

Extend the scroll container with touch dragging, trackpad deltas, axis locking and momentum. Hand unused motion to the parent at an edge, apply wheel deltas as delivered, and synthesize deceleration only for touch drags managed by Pigment.

## 5. Drag and drop

Give a drag session a preview, a set of eligible targets and a reversible drop proposal. Use layer reordering to exercise insertion feedback, edge autoscroll, Escape to cancel and a keyboard equivalent that moves the item to the same destinations.

## 6. Expressive pen input

Collect timestamped pen samples with pressure and tilt and expose them in local scene coordinates. Render a provisional tip from predicted samples where available, then replace it with measured points as they arrive so the final stroke follows the recorded gesture.
