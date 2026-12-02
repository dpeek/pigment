# Accessibility

## 1. A semantic tree for the scene

Give controls stable semantic identities with a role, accessible name, value and supported actions. Project these into browser accessibility elements from one adapter, starting with the buttons that the dock and Components explorer currently expose separately.

## 2. Reading order and focus scopes

Let a group specify logical traversal order and let composite controls manage focus among their children. Opening a modal should move focus inside it, exclude the background from navigation, and restore focus to the opener on dismissal.

## 3. Actions beyond pointer gestures

Expose named actions for operations such as moving a layer, adjusting a numeric field and revealing a row’s menu. Route each assistive action to the same edit as the corresponding gesture, including its undo behavior, and announce the result once.

## 4. Platform appearance and text preferences

Feed text scale, increased contrast, forced colors and reduced motion into layout and appearance resolution. Exercise combinations in the Components explorer, including a focused button whose label wraps and a selected item distinguishable without color.

## 5. Touch exploration of complex views

Update semantic bounds as nodes scroll, clip and transform so a finger encounters the control beneath it. For virtualized collections, retain the focused item’s identity and reveal the next item before moving accessibility focus to it.

## 6. Screen reader interaction tests

Capture semantic tree and focus changes in repeatable tests, then exercise representative flows with VoiceOver and TalkBack. Opening the icon picker, choosing an icon and returning to its field should yield an intelligible sequence of names, actions and announcements.
