/**
 * The pieces another server needs to offer the same Garmin tools, such as
 * the hosted version on paceva.app that ChatGPT connects to. No CLI, no
 * installer, nothing that touches the disk unless asked (pass cacheFile: null).
 */
export { GarminClient, GarminError, KEY_PAGE, type GarminClientOptions } from "./garmin.js";
export { INSTRUCTIONS, registerTools, type ClientSource, type ToolHost, type ToolOptions } from "./tools.js";
export { VERSION } from "./version.js";
