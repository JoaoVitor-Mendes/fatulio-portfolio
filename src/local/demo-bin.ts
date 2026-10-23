import { startDemoServer } from "./demo.js";
try {
  if (process.argv.length !== 2 || !process.env.FATULIO_DEMO_ROOT || !process.env.FATULIO_DEMO_ORIGIN) throw new Error();
  const app = await startDemoServer({ root: process.env.FATULIO_DEMO_ROOT, origin: process.env.FATULIO_DEMO_ORIGIN });
  process.stdout.write("Demonstração fictícia iniciada em modo somente consulta.\n");
  let stopping = false;
  const stop = () => { if (stopping) return; stopping = true; const timer = setTimeout(() => { app.server.closeAllConnections(); process.exit(1); }, 15000); timer.unref(); app.server.close(() => { clearTimeout(timer); process.exitCode = 0; }); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
} catch { process.stderr.write("Não foi possível iniciar a demonstração isolada.\n"); process.exitCode = 1; }
