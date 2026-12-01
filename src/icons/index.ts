import select from './select.svg?raw';
import rectangle from './rectangle.svg?raw';
import undo from './undo.svg?raw';
import redo from './redo.svg?raw';
import reset from './reset.svg?raw';
import duplicate from './duplicate.svg?raw';
import deleteIcon from './delete.svg?raw';
import rotation from './angle.svg?raw';
import cornerRadius from './radius.svg?raw';
import strokeWidth from './stroke-width.svg?raw';
import alignLeft from './arrange-align-left.svg?raw';
import alignCenterX from './arrange-align-center-x.svg?raw';
import alignRight from './arrange-align-right.svg?raw';
import alignTop from './arrange-align-top.svg?raw';
import alignCenterY from './arrange-align-center-y.svg?raw';
import alignBottom from './arrange-align-bottom.svg?raw';
import distributeX from './arrange-distribute-x.svg?raw';
import distributeY from './arrange-distribute-y.svg?raw';

export const toolbarIcons = { select, rectangle, duplicate, delete: deleteIcon, undo, redo, reset } as const;
export const propertyIcons = { rotation, cornerRadius, strokeWidth } as const;
export const arrangementIcons = {
  'align-left': alignLeft, 'align-center-x': alignCenterX, 'align-right': alignRight,
  'align-top': alignTop, 'align-center-y': alignCenterY, 'align-bottom': alignBottom,
  'distribute-x': distributeX, 'distribute-y': distributeY,
} as const;
