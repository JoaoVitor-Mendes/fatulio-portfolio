import { startLocalServer } from "./server.js";
import { productionConfig } from "../config/production.js";

try {
  if (process.argv.length !== 2) throw new Error();
  const running = await startLocalServer(await productionConfig());
  process.stdout.write("Fatulio iniciado em modo de produção autenticado.\n");
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    const timer = setTimeout(() => { running.server.closeAllConnections(); process.exit(1); }, 60_000);
    timer.unref();
    running.server.close(error => { clearTimeout(timer); process.exitCode = error ? 1 : 0; });
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} catch {
  process.stderr.write("Falha ao iniciar produção. Confira configuração, volume, permissões e credencial do titular.\n");
  process.exitCode = 1;
}
