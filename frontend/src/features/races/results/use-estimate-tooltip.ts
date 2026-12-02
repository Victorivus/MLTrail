import { useCallback, useRef, type PointerEvent } from "react";

/**
 * One tooltip for every estimated cell, positioned by event delegation and
 * direct DOM writes: a React tooltip per cell (or a re-render on every hover)
 * would cost frames on a 2,500-row table. Render <EstimateTooltip ref={ref} />.
 */
export function useEstimateTooltip() {
  const ref = useRef<HTMLDivElement>(null);

  const hide = useCallback(() => {
    const tip = ref.current;
    if (tip) tip.hidden = true;
  }, []);

  const onPointerOver = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const tip = ref.current;
      if (!tip) return;
      const target = event.target instanceof Element ? event.target : null;
      const cell = target?.closest("[data-estimated]");
      if (!cell) {
        hide();
        return;
      }
      const rect = cell.getBoundingClientRect();
      tip.hidden = false;
      const width = tip.offsetWidth;
      const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
      const below = rect.bottom + 8 + tip.offsetHeight < window.innerHeight;
      tip.style.left = `${left}px`;
      tip.style.top = `${below ? rect.bottom + 6 : rect.top - tip.offsetHeight - 6}px`;
    },
    [hide],
  );

  return { ref, hide, onPointerOver };
}
