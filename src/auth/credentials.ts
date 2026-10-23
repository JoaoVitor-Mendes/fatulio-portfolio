import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { LocalError } from "../local/errors.js";

const credentialSchema = z.strictObject({
  version: z.literal(1), algorithm: z.literal("scrypt"), revision: z.uuid(),
  salt: z.string().regex(/^[a-f0-9]{32}$/), hash: z.string().regex(/^[a-f0-9]{128}$/),
});
export type Credential = z.infer<typeof credentialSchema>;
export const passwordSchema = z.string().min(12).max(256);
const filename = "credential.json";

async function directoryCheck(directory: string): Promise<void> {
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new LocalError("AUTH_CONFIG");
}
export async function readCredential(directory: string): Promise<Credential> {
  try {
    await directoryCheck(directory);
    const path = join(directory, filename);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw new LocalError("AUTH_CONFIG");
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.size > 4096) throw new LocalError("AUTH_CONFIG");
      // Leitura limitada mesmo se outro processo aumentar o arquivo durante a leitura.
      const buffer = Buffer.alloc(4097);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > 4096) throw new LocalError("AUTH_CONFIG");
      return credentialSchema.parse(JSON.parse(buffer.subarray(0, bytesRead).toString("utf8")));
    } finally { await handle.close(); }
  } catch { throw new LocalError("AUTH_CONFIG"); }
}
function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, Buffer.from(salt, "hex"), 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (error, key) => {
      if (error) reject(new LocalError("AUTH_CONFIG")); else resolve(key);
    });
  });
}
export async function verifyPassword(credential: Credential, password: string): Promise<boolean> {
  if (!passwordSchema.safeParse(password).success) return false;
  const derived = await derive(password, credential.salt);
  try { return timingSafeEqual(derived, Buffer.from(credential.hash, "hex")); }
  finally { derived.fill(0); }
}
export async function setPassword(directory: string, password: string, reset = false): Promise<void> {
  if (!passwordSchema.safeParse(password).success) throw new LocalError("INVALID_INPUT");
  let lock: Awaited<ReturnType<typeof open>> | undefined;
  let temporary: string | undefined;
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await directoryCheck(directory);
    lock = await open(join(directory, ".credential.lock"), "wx", 0o600);
    if (reset) await readCredential(directory);
    else {
      try { await lstat(join(directory, filename)); throw new LocalError("AUTH_CONFIG"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    const salt = randomBytes(16).toString("hex");
    const derived = await derive(password, salt);
    const credential: Credential = { version: 1, algorithm: "scrypt", revision: randomUUID(), salt, hash: derived.toString("hex") };
    derived.fill(0);
    temporary = join(directory, `.credential-${randomUUID()}.tmp`);
    const handle = await open(temporary, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(credential)); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, join(directory, filename));
    temporary = undefined;
  } catch { throw new LocalError("AUTH_CONFIG"); }
  finally {
    if (temporary) await unlink(temporary).catch(() => {});
    if (lock) { await lock.close(); await unlink(join(directory, ".credential.lock")); }
  }
}
