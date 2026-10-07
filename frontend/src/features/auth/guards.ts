import { notFound, redirect, type ParsedLocation } from "@tanstack/react-router";

import type { Me } from "@/lib/api/schema";
import type { RouterContext } from "@/lib/router-context";

import { meQueryOptions } from "./api";
import { safeRedirect } from "./redirect";

/** beforeLoad for authenticated routes: sends visitors to /login and back afterwards. */
export async function requireUser({
  context,
  location,
}: {
  context: RouterContext;
  location: ParsedLocation;
}): Promise<{ me: Me }> {
  // Cached /me while fresh (5 min), refetched after that, so revoked sessions are noticed.
  const me = await context.queryClient.query(meQueryOptions(context.api));
  if (!me) {
    throw redirect({
      to: "/login",
      search: { redirect: location.href === "/" ? undefined : location.href },
      replace: true,
    });
  }
  return { me };
}

/** beforeLoad for admin-only routes. Non-admins get a 404, like the API, not a hint that it exists. */
export function requireAdmin({ context }: { context: { me: Me } }): void {
  if (context.me.role !== "admin") throw notFound();
}

/** beforeLoad for /login and /invite: a logged-in user goes straight to where they were headed. */
export async function redirectIfLoggedIn({
  context,
  target,
}: {
  context: RouterContext;
  target: unknown;
}): Promise<void> {
  const me = await context.queryClient.query(meQueryOptions(context.api));
  if (me) throw redirect({ href: safeRedirect(target), replace: true });
}
