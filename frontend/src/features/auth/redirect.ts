/**
 * Where to go after login. Only same-origin paths are accepted, so a crafted
 * link like /login?redirect=https://evil.example can't bounce users off-site.
 */
export function safeRedirect(target: unknown, fallback = "/"): string {
  if (typeof target !== "string") return fallback;
  if (!target.startsWith("/") || target.startsWith("//") || target.startsWith("/\\")) {
    return fallback;
  }
  // Control characters can smuggle schemes past naive checks in some browsers.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point.
  if (/[\u0000-\u001f\u007f]/.test(target)) return fallback;
  // Never loop back into the auth screens.
  if (/^\/(login|invite)(\/|\?|#|$)/.test(target)) return fallback;
  return target;
}
