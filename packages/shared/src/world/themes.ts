import type { Finish } from "./schema.js";

/**
 * Office themes (M10): the light, the sky behind the windows and the floor finishes. Chosen by
 * an admin for everyone; the web draws them. Plain data, so the server can check the id.
 */
export type Theme = {
  id: string;
  name: string;
  about: string;
  background: string;
  sun: { color: string; intensity: number };
  fill: { color: string; intensity: number };
  /** Sky and ground colours of the hemisphere light, and its strength. */
  hemisphere: [string, string, number];
  shafts: { color: string; strength: number };
  /** Floor finish colours that differ from the daylight ones. */
  finishes: Partial<Record<Finish, string>>;
  /** Interior wall colour. */
  wall: string;
};

export const THEMES: readonly Theme[] = [
  {
    id: "daylight", name: "Daylight", about: "Late-morning sun through the windows, warm oak and soft carpets.",
    background: "#DFE5EA", sun: { color: "#ffe2bc", intensity: 3.2 }, fill: { color: "#dce6f5", intensity: 0.35 },
    hemisphere: ["#dde3ea", "#d2c6b1", 1.45], shafts: { color: "#ffe7c2", strength: 0.2 }, finishes: {}, wall: "#F4F4F2",
  },
  {
    id: "evening", name: "Evening", about: "Low golden sun, warmer walls and deeper carpets for the end of the day.",
    background: "#c9b9a8", sun: { color: "#ffb36b", intensity: 2.6 }, fill: { color: "#8fa0c8", intensity: 0.3 },
    hemisphere: ["#d9c2a6", "#9c8a74", 1.15], shafts: { color: "#ffb36b", strength: 0.32 },
    finishes: { oak: "#b8946c", terrazzo: "#d2c7b8", light: "#cfc6ba", carpet_slate: "#7f8892", carpet_sage: "#8a947f", carpet_sand: "#a8977f", carpet_stone: "#94918c", carpet_charcoal: "#6f7277" },
    wall: "#efe6da",
  },
  {
    id: "nordic", name: "Nordic", about: "Cool white light, pale ash floors and light grey carpets.",
    background: "#e8edf1", sun: { color: "#f4f6ff", intensity: 3.0 }, fill: { color: "#e6eefc", intensity: 0.45 },
    hemisphere: ["#eef2f6", "#dcdcd6", 1.6], shafts: { color: "#f3f6ff", strength: 0.12 },
    finishes: { oak: "#e0d2bd", terrazzo: "#ebe9e4", light: "#e3e4e5", carpet_slate: "#c3c9cf", carpet_sage: "#c6cdc2", carpet_sand: "#d5cdc1", carpet_stone: "#c9c8c6", carpet_charcoal: "#a9adb2" },
    wall: "#fbfbfa",
  },
];
export const themeById = (id: string): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0];
export const isThemeId = (id: string): boolean => THEMES.some((t) => t.id === id);
