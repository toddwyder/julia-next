'use client';

import { useRef, type MouseEvent, type PointerEvent } from 'react';

// How far a finger travels sideways before it counts, so that a shaky tap still ticks.
const FAR = 60;

/** Handlers for a row that a finger may swipe either way. A mouse or pen does nothing. */
export function useSwipe() {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const swiped = useRef(false);
  const rest = (row: HTMLElement) => {
    start.current = null;
    row.style.transform = '';
  };
  return (onSwipe: () => void) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      swiped.current = false;
      if (event.pointerType === 'touch' && event.isPrimary) start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (start.current?.id !== event.pointerId) return;
      event.currentTarget.style.transform = `translateX(${Math.max(-FAR, Math.min(FAR, event.clientX - start.current.x))}px)`;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (start.current?.id !== event.pointerId) return;
      const across = Math.abs(event.clientX - start.current.x);
      const down = Math.abs(event.clientY - start.current.y);
      rest(event.currentTarget);
      if (across < FAR || across < down * 2) return;
      swiped.current = true;
      onSwipe();
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => rest(event.currentTarget),
    // A swipe is not also a tap on the checkbox.
    onClickCapture: (event: MouseEvent) => {
      if (swiped.current) event.preventDefault();
      swiped.current = false;
    },
  });
}
