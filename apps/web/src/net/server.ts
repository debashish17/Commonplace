/** Where the office server is. Set at build time; the default is the local one. */
export const serverUrl = (): string =>
  (import.meta.env.VITE_SERVER_URL as string | undefined) ?? "http://localhost:2567";

/** Its errors are written small: "nobody else is here" -> "Nobody else is here." */
export const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
