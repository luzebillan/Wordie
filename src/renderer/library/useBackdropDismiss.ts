import { useRef, type PointerEventHandler } from 'react';

export type BackdropDismissHandlers = Readonly<{
  onPointerDown: PointerEventHandler<HTMLElement>;
  onPointerUp: PointerEventHandler<HTMLElement>;
  onPointerCancel: PointerEventHandler<HTMLElement>;
}>;

/**
 * Dismisses a modal only when both pointerdown and pointerup occur directly on
 * the backdrop, preventing text-selection drags ending outside the surface from
 * closing the dialog.
 */
export function useBackdropDismiss(onDismiss: () => void, enabled = true): BackdropDismissHandlers {
  const pressedRef = useRef(false);

  return {
    onPointerDown: (event) => {
      pressedRef.current = enabled && event.target === event.currentTarget;
    },
    onPointerUp: (event) => {
      const shouldDismiss = enabled && pressedRef.current && event.target === event.currentTarget;
      pressedRef.current = false;
      if (shouldDismiss) onDismiss();
    },
    onPointerCancel: () => {
      pressedRef.current = false;
    },
  };
}
