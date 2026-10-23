import { fileURLToPath } from "node:url";
import { LocalError } from "../local/errors.js";

export const privateRoot = fileURLToPath(new URL("../../private-fixtures/", import.meta.url));
export const authDirectory = fileURLToPath(new URL("../../private-fixtures/auth/", import.meta.url));
export function localConfig(args: string[]) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--auth")) throw new LocalError("AUTH_CONFIG");
  return {
    root: fileURLToPath(new URL("../../private-fixtures/library/", import.meta.url)),
    recoveryRoot: privateRoot,
    ...(args[0] === "--auth" ? { auth: { directory: authDirectory } } : {}),
  };
}
