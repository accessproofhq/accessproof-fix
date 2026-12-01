import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const NAME = "accessproof-fix";
export const VERSION: string = (require("../package.json") as { version: string }).version;
export const HOME = "https://accessproofhq.vercel.app";
export const STANDARD = "WCAG 2.2 A and AA";
export const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
