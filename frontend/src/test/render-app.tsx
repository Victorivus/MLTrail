import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { App } from "@/app";
import { createHandlers } from "@/mocks/handlers";
import { server } from "@/mocks/node";
import { createMockState, type MockState } from "@/mocks/state";
import { createApp } from "@/router";

/**
 * Renders the whole app (router, query cache, API client) at `path`,
 * against a fresh in-memory mock server.
 */
export function renderApp(path: string, overrides: Partial<MockState> = {}) {
  const state = createMockState(overrides);
  server.use(...createHandlers(state));
  const app = createApp({ history: createMemoryHistory({ initialEntries: [path] }) });
  // Tests assert final states; retries would only slow down error paths.
  app.queryClient.setDefaultOptions({
    queries: { ...app.queryClient.getDefaultOptions().queries, retry: false },
  });
  const user = userEvent.setup();
  const view = render(<App app={app} />);
  const location = () => app.router.state.location;
  return { ...view, ...app, state, user, location };
}
