import { useEffect, useState } from "react";

export interface CountdownStart {
  seconds: number;
}

/**
 * Seconds left in a countdown that ticks once a second. Pass a new object to
 * restart it (e.g. on each 429); pass null for "no countdown" (returns 0).
 */
export function useCountdown(start: CountdownStart | null): number {
  const [state, setState] = useState({ source: start, remaining: start?.seconds ?? 0 });

  // A new countdown resets during render (React's "adjust state on prop change").
  if (state.source !== start) {
    setState({ source: start, remaining: start?.seconds ?? 0 });
  }

  useEffect(() => {
    if (!start || start.seconds <= 0) return;
    const timer = window.setInterval(() => {
      setState((current) =>
        current.source === start && current.remaining > 0
          ? { ...current, remaining: current.remaining - 1 }
          : current,
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [start]);

  return state.source === start ? state.remaining : (start?.seconds ?? 0);
}
