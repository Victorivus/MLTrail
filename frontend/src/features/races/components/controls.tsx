/** Small form controls used across the race views (native elements, themed). */
import { ChevronDownIcon } from "lucide-react";
import { useId, type ComponentProps, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export function NativeSelect({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <div className={cn("relative", className)}>
      <select
        className={cn(
          "h-9 w-full appearance-none rounded-md border border-input bg-card py-1.5 pr-8 pl-3 text-sm text-foreground shadow-xs",
          "focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/25 focus-visible:outline-none",
          "disabled:cursor-not-allowed disabled:opacity-60",
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
    </div>
  );
}

/** A labelled select stacked over its label (for toolbars). */
export function SelectField({
  label,
  value,
  onChange,
  children,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("grid gap-1", className)}>
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <NativeSelect
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {children}
      </NativeSelect>
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** Shown as the option's tooltip and accessible description. */
  hint?: string;
  disabled?: boolean;
}

/** A radio group drawn as a segmented control (keyboard: arrow keys, like any radio group). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  hideLabel = false,
}: {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  hideLabel?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className={cn("grid gap-1", className)}>
      <legend
        className={cn("mb-1 text-xs font-medium text-muted-foreground", hideLabel && "sr-only")}
      >
        {label}
      </legend>
      <div className="grid w-full grid-cols-2 gap-0.5 rounded-md border bg-muted p-0.5 sm:inline-flex sm:h-9 sm:w-auto">
        {options.map((option) => (
          <label
            key={option.value}
            title={option.hint}
            className={cn(
              "relative flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-[5px] px-3 text-[0.8125rem] font-medium whitespace-nowrap text-muted-foreground transition-colors select-none sm:flex-none",
              "hover:text-foreground has-[:checked]:bg-card has-[:checked]:text-foreground has-[:checked]:shadow-xs",
              "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-ring",
              "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              disabled={option.disabled}
              onChange={() => {
                onChange(option.value);
              }}
              className="sr-only"
            />
            <span className="truncate">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** An on/off switch with its label (a styled checkbox with role="switch"). */
export function SwitchField({
  label,
  checked,
  onChange,
  description,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2.5" title={description}>
      <span className="relative inline-flex h-5 w-9 shrink-0">
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={checked}
          aria-describedby={description ? `${id}-description` : undefined}
          onChange={(event) => {
            onChange(event.target.checked);
          }}
          className="peer absolute inset-0 cursor-pointer appearance-none rounded-full bg-input/40 transition-colors checked:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute top-0.5 left-0.5 size-4 rounded-full bg-card shadow-sm transition-transform peer-checked:translate-x-4"
        />
      </span>
      <label htmlFor={id} className="cursor-pointer text-sm font-medium">
        {label}
      </label>
      {description ? (
        <span id={`${id}-description`} className="sr-only">
          {description}
        </span>
      ) : null}
    </div>
  );
}
