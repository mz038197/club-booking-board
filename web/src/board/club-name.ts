/**
 * The 社團名稱 rule, shared by the board and the server, the same as the 教師保留 name
 * rule (./hold-name.ts): required, at most 20 字 (Unicode code points after trimming).
 */

export const MAX_CLUB_NAME_LENGTH = 20;

/** Why a 社團名稱 is refused, or null when it is fine. Check the trimmed value. */
export function clubNameError(club: string): { code: "MISSING_CLUB" | "INVALID_CLUB"; message: string } | null {
  const length = [...club.trim()].length;
  if (length === 0) return { code: "MISSING_CLUB", message: "預約時一定要附上社團名稱（club），例如「熱舞社」" };
  if (length > MAX_CLUB_NAME_LENGTH) {
    return { code: "INVALID_CLUB", message: `社團名稱最多 ${MAX_CLUB_NAME_LENGTH} 字，請縮短後再預約` };
  }
  return null;
}
