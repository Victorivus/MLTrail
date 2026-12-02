import { useNavigate } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useId, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Name search that opens My results with the query (`/me/results?q=`). */
export function QuickSearch() {
  const { t } = useTranslation("home");
  const navigate = useNavigate();
  const inputId = useId();
  const [value, setValue] = useState("");

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = value.trim();
    void navigate({ to: "/me/results", search: { q: q === "" ? undefined : q } });
  }

  return (
    <form role="search" onSubmit={submit} className="flex w-full gap-2 sm:w-80">
      <label htmlFor={inputId} className="sr-only">
        {t("search.label")}
      </label>
      <div className="relative flex-1">
        <SearchIcon
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id={inputId}
          type="search"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={t("search.placeholder")}
          autoComplete="off"
          className="pl-9"
        />
      </div>
      <Button type="submit" variant="outline">
        {t("search.submit")}
      </Button>
    </form>
  );
}
