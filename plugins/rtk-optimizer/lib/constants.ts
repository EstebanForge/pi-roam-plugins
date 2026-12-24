import { homedir } from "node:os";
import { join } from "node:path";

export const EXTENSION_NAME = "pi-rtk-optimizer";
export const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "pi", "rtk-optimizer");
export const CONFIG_PATH = join(CONFIG_DIR, "config.json");
