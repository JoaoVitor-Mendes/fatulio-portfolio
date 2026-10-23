import { startLocalServer } from "./server.js";
import { localConfig } from "../config/local.js";

try {
  const running = await startLocalServer(localConfig(process.argv.slice(2)));
  process.stdout.write(`Fatulio local: ${running.url}\nSomente neste computador. Para encerrar: Ctrl+C.\n`);
  const stop = () => running.server.close(() => { process.exitCode = 0; });
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} catch {
  process.stderr.write("Não foi possível iniciar o Fatulio local. Confira a porta 3210, os argumentos e, no modo autenticado, a credencial configurada com pnpm auth:setup.\n");
  process.exitCode = 1;
}
