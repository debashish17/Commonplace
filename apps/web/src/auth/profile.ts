import { accountApi } from "../api/account.js";
import { useMe } from "../office/me.js";
import { getAuthToken, getSupabase, useAuth } from "./session.js";

/**
 * The profile page's account actions (verified builds): the signed-in email, renaming
 * yourself, changing your password. Errors come back as messages to show, never thrown.
 */

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.";
}

/** The email the account signs in with (Supabase's own record), or null. */
export async function accountEmail(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getUser();
    return data.user?.email ?? null;
  } catch {
    return null;
  }
}

/** Renames you for the whole team; the office name tag follows. Null on success. */
export async function renameMe(displayName: string): Promise<string | null> {
  try {
    const token = await getAuthToken();
    if (!token) return "Your session has ended. Sign in again.";
    const me = await accountApi.renameMe(token, displayName.trim());
    useAuth.setState({ me });
    useMe.getState().setName(me.displayName);
    return null;
  } catch (err) {
    return messageOf(err);
  }
}

export const PASSWORD_MIN = 8;

/** Sets a new password for the signed-in account. Null on success. */
export async function changePassword(password: string): Promise<string | null> {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  try {
    const { error } = await getSupabase().auth.updateUser({ password });
    return error ? error.message : null;
  } catch (err) {
    return messageOf(err);
  }
}
