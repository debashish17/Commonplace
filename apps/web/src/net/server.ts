/** Where the office server is. Set at build time; the default is the local one. */
export const serverUrl = (): string =>
  (import.meta.env.VITE_SERVER_URL as string | undefined) ?? "http://localhost:2567";
