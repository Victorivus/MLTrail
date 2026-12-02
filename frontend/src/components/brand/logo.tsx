import { cn } from "@/lib/utils";

/** The MLTrail mark: a peak with a switchback trail climbing it. */
export function LogoMark({
  className,
  inverted = false,
}: {
  className?: string;
  /** For dark brand surfaces (the login panel), where the green tile would disappear. */
  inverted?: boolean;
}) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-8 shrink-0", className)}>
      <rect
        width="32"
        height="32"
        rx="8"
        className={inverted ? "fill-brand-panel-foreground" : "fill-primary"}
      />
      <path
        d="M4.5 24.5 11.6 13.2l3.1 4.6 4.6-7.3 8.2 14Z"
        className={inverted ? "fill-brand-panel" : "fill-primary-foreground"}
        opacity="0.96"
      />
      <path
        d="M8.6 24.5c2.6-.9 5.6-1.1 7.5-2.4 1.5-1-1.5-1.9-.2-3 1-.8 2.6-1.2 3.4-2.5.5-.9.3-2.1.1-3.3"
        fill="none"
        className="stroke-terracotta"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeDasharray="0.01 2.6"
      />
      <circle cx="19.4" cy="10.7" r="1.35" className="fill-terracotta" />
    </svg>
  );
}

/** Mark plus the "MLTrail" wordmark. The name is real text, so it reads and translates. */
export function Logo({
  name,
  className,
  inverted = false,
}: {
  name: string;
  className?: string;
  inverted?: boolean;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark inverted={inverted} />
      <span className="text-[1.0625rem] font-semibold tracking-tight">
        <span>{name.slice(0, 2)}</span>
        <span className={inverted ? "text-brand-panel-accent" : "text-primary"}>
          {name.slice(2)}
        </span>
      </span>
    </span>
  );
}
