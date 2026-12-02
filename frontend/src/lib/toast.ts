/**
 * A tiny toast store: `toast({ title })` from anywhere (hooks, query
 * callbacks), rendered by <Toaster /> in the app layout. Toasts are for news
 * that arrives while the user may be elsewhere (a training finished); for
 * the result of something they just did on the page, show it inline.
 */
import type { LinkProps } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";

export type ToastVariant = "default" | "success" | "destructive";

export interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  /** An in-app link shown as the toast's action. */
  action?: { label: string; to: NonNullable<LinkProps["to"]> };
  /** Auto-dismiss after this many ms (default 7000; 0 keeps it until closed). */
  durationMs?: number;
}

export interface Toast extends ToastInput {
  id: number;
}

let toasts: readonly Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const listener of listeners) listener();
}

export function dismissToast(id: number): void {
  const timer = timers.get(id);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(id);
  toasts = toasts.filter((item) => item.id !== id);
  emit();
}

export function toast(input: ToastInput): number {
  const id = nextId++;
  // Newest last; keep at most three on screen.
  toasts = [...toasts, { ...input, id }].slice(-3);
  const duration = input.durationMs ?? 7000;
  if (duration > 0)
    timers.set(
      id,
      setTimeout(() => dismissToast(id), duration),
    );
  emit();
  return id;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useToasts(): readonly Toast[] {
  return useSyncExternalStore(
    subscribe,
    () => toasts,
    () => toasts,
  );
}
