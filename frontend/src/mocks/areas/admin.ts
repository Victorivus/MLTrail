import type { MockTools } from "../handlers";
import type { MockState } from "../state";

/** Admin: users and invites. Keep this area's fake data inside this function, so each test starts fresh. */
export function createAdminHandlers(_state: MockState, _tools: MockTools) {
  return [];
}
