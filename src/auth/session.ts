import { randomBytes } from "node:crypto";
import { readCredential, verifyPassword } from "./credentials.js";
import { LocalError } from "../local/errors.js";

export const IDLE_MS = 30 * 60_000, ABSOLUTE_MS = 8 * 60 * 60_000;
export const LOGIN_WINDOW_MS = 15 * 60_000, LOGIN_LIMIT = 5;
type Session = { created: number; seen: number; revision: string; confirmationAttempts: number[]; confirming: boolean };

export class LocalAuth {
  readonly directory: string;
  private readonly now: () => number;
  private readonly sessions = new Map<string, Session>();
  private attempts: number[] = [];
  private loggingIn = false;
  private revision = "";
  constructor(directory: string, now: () => number = Date.now) { this.directory = directory; this.now = now; }
  private async credential() {
    try {
      const credential = await readCredential(this.directory);
      if (credential.revision !== this.revision) { this.sessions.clear(); this.revision = credential.revision; }
      return credential;
    } catch (error) { this.sessions.clear(); throw error; }
  }
  async initialize(): Promise<void> { await this.credential(); }
  reserveAttempt(): void {
    const now = this.now();
    this.attempts = this.attempts.filter(time => now - time < LOGIN_WINDOW_MS);
    if (this.loggingIn || this.attempts.length >= LOGIN_LIMIT) throw new LocalError("LOGIN_LIMIT");
    this.attempts.push(now);
    this.loggingIn = true;
  }
  releaseAttempt(): void { this.loggingIn = false; }
  reserveCodeGeneration(token: string): void {
    const session = this.sessions.get(token);
    if (!session) throw new LocalError("UNAUTHORIZED");
    const now = this.now();
    session.confirmationAttempts = session.confirmationAttempts.filter(time => now - time < LOGIN_WINDOW_MS);
    if (session.confirming || session.confirmationAttempts.length >= LOGIN_LIMIT) throw new LocalError("LOGIN_LIMIT");
    session.confirmationAttempts.push(now);
    session.confirming = true;
  }
  releaseCodeGeneration(token: string, succeeded: boolean): void {
    const session = this.sessions.get(token);
    if (!session) return;
    session.confirming = false;
    if (succeeded) session.confirmationAttempts = [];
  }
  async login(password: string): Promise<string> {
    const credential = await this.credential();
    if (!await verifyPassword(credential, password)) throw new LocalError("UNAUTHORIZED");
    // Uma redefinição durante a derivação também invalida a tentativa em curso.
    if ((await this.credential()).revision !== credential.revision) throw new LocalError("UNAUTHORIZED");
    const now = this.now();
    this.prune(now);
    if (this.sessions.size >= 8) this.sessions.delete(this.sessions.keys().next().value!);
    const token = randomBytes(32).toString("hex");
    this.sessions.set(token, { created: now, seen: now, revision: credential.revision, confirmationAttempts: [], confirming: false });
    return token;
  }
  private prune(now: number): void {
    for (const [token, session] of this.sessions) {
      if (now - session.seen >= IDLE_MS || now - session.created >= ABSOLUTE_MS) this.sessions.delete(token);
    }
  }
  async authorize(token: string): Promise<void> {
    await this.credential();
    const now = this.now();
    this.prune(now);
    const session = this.sessions.get(token);
    if (!session || session.revision !== this.revision) throw new LocalError("UNAUTHORIZED");
    session.seen = now;
  }
  logout(token: string): void { this.sessions.delete(token); }
  clear(): void { this.sessions.clear(); }
}
