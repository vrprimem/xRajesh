// The colour mode the person chose: Light, Dark, or Auto (follow the phone or computer). Kept in a plain cookie so the
// server can paint the right mode on the very first frame. Nothing here is secret, so the cookie is not httpOnly and
// the browser sets it itself when the switch is used.

// A new name, so everyone starts on matte black once; the switch still offers Light and Auto.
export const THEME_COOKIE = "vr-theme2";

export type ThemeMode = "light" | "dark" | "auto";

/** No choice yet means Dark (matte black); "auto" follows the device; anything else (tampering) is Dark too. */
export function readThemeMode(value: string | null | undefined): ThemeMode {
  return value === "light" || value === "auto" ? value : "dark";
}
