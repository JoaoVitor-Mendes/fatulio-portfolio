import { lstat, open, realpath, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

function invalid(): never { throw new Error("Configuração de produção inválida ou armazenamento indisponível."); }

export function productionSettings(env: NodeJS.ProcessEnv = process.env) {
  if (env.FATULIO_MODE !== "production") invalid();
  const value = env.FATULIO_ORIGIN;
  if (!value) invalid();
  let origin: URL;
  try { origin = new URL(value); } catch { return invalid(); }
  if (origin.protocol !== "https:" || origin.origin !== value || origin.username || origin.password ||
      !origin.hostname.includes(".") || origin.hostname === "localhost" || origin.port) invalid();
  const directory = env.FATULIO_DATA_ROOT;
  if (!directory || !isAbsolute(directory) || directory !== resolve(directory)) invalid();
  return { origin: value, directory, authDirectory: join(directory, "auth") };
}

export async function productionConfig(env: NodeJS.ProcessEnv = process.env) {
  const settings = productionSettings(env);
  for (const path of [settings.directory, join(settings.directory, "library"), join(settings.directory, "recovery"), settings.authDirectory]) {
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(path) !== resolve(path)) invalid();
    const probe = join(path, `.write-probe-${randomUUID()}`);
    const handle = await open(probe, "wx", 0o600);
    try { await handle.sync(); } finally { await handle.close(); await unlink(probe); }
  }
  return {
    root: join(settings.directory, "library"),
    recoveryRoot: join(settings.directory, "recovery"),
    port: 3210,
    auth: { directory: settings.authDirectory },
    production: { origin: settings.origin },
  };
}
