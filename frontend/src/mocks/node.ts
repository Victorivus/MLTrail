import { setupServer } from "msw/node";

/** The MSW server for Vitest. Tests install handlers per test with `server.use(...)`. */
export const server = setupServer();
