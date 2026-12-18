"use client";

import { useState } from "react";

interface CardDrag {
  /** The slot being dragged, if any. */
  dragging: number | null;
  /** Spread on the row's list; its cards carry `data-slot`. */
  handlers: {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onLostPointerCapture: () => void;
  };
}

/** The slot id a card carries in `data-slot`. */
const slotOf = (card: HTMLElement) => Number(card.dataset.slot);

/**
 * Dragging cards within one row, by mouse or finger. The card follows the pointer by
 * taking the place of whichever card's middle is nearest, so the row reorders as it
 * moves; `onMove` gets the dragged slot and its new place in the row. Does nothing unless `enabled`.
 */
export function useCardDrag(enabled: boolean, onMove: (id: number, index: number) => void): CardDrag {
  const [dragging, setDragging] = useState<number | null>(null);
  const end = () => setDragging(null);

  return {
    dragging: enabled ? dragging : null,
    handlers: {
      onPointerDown: (event) => {
        const card = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-slot]") : null;

        if (!enabled || !card || event.button !== 0) return;

        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(slotOf(card));
      },
      onPointerMove: (event) => {
        if (!enabled || dragging === null) return;

        const cards = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-slot]")];

        const distances = cards.map((card) => {
          const box = card.getBoundingClientRect();

          return Math.hypot(event.clientX - (box.left + box.width / 2), event.clientY - (box.top + box.height / 2));
        });

        const nearest = distances.indexOf(Math.min(...distances));
        const from = cards.findIndex((card) => slotOf(card) === dragging);

        if (nearest !== -1 && nearest !== from) onMove(dragging, nearest);
      },
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
    },
  };
}
