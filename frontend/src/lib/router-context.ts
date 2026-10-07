import type { QueryClient } from "@tanstack/react-query";

import type { ApiClient } from "./api/client";

/** What every route's beforeLoad/loader receives (see src/router.tsx). */
export interface RouterContext {
  queryClient: QueryClient;
  api: ApiClient;
}
