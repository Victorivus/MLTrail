/** Mirrors the server policy (docs/refactor/07-security.md): 12–128 characters, no composition rules. */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordProblem = { rule: "tooShort"; count: number } | { rule: "tooLong" } | null;

/** Counts code points, like the server (Python's len), so emoji count once. */
export function passwordLength(password: string): number {
  return Array.from(password).length;
}

export function checkPassword(password: string): PasswordProblem {
  const length = passwordLength(password);
  if (length < PASSWORD_MIN_LENGTH) return { rule: "tooShort", count: length };
  if (length > PASSWORD_MAX_LENGTH) return { rule: "tooLong" };
  return null;
}
