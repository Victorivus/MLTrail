import type { Me, SessionOut as Session } from "@/lib/api/schema";

/** The in-memory "server" the MSW handlers read and mutate. One per test / per dev page load. */
export interface MockState {
  loggedIn: boolean;
  me: Me;
  password: string;
  sessions: Session[];
  /** Every request the handlers saw, for assertions (method, path, CSRF header). */
  calls: { method: string; path: string; search: string; csrf: string | null }[];
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export const MOCK_PASSWORD = "correct horse battery";

export function createMockState(overrides: Partial<MockState> = {}): MockState {
  return {
    loggedIn: true,
    me: {
      id: 1,
      username: "victor",
      email: "victor@example.com",
      role: "admin",
      csrf_token: "csrf-test-token",
    },
    password: MOCK_PASSWORD,
    sessions: [
      {
        id: "sess-current",
        created_at: minutesAgo(60 * 26),
        last_seen_at: minutesAgo(0),
        user_agent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
        ip: "203.0.113.24",
        current: true,
      },
      {
        id: "sess-phone",
        created_at: minutesAgo(60 * 24 * 9),
        last_seen_at: minutesAgo(42),
        user_agent:
          "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",
        ip: "198.51.100.7",
        current: false,
      },
      {
        id: "sess-work",
        created_at: minutesAgo(60 * 24 * 30),
        last_seen_at: minutesAgo(60 * 24 * 3),
        user_agent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0",
        ip: null,
        current: false,
      },
    ],
    calls: [],
    ...overrides,
  };
}
