// Permite executar o TypeScript do projeto com o type-stripping nativo do Node 24 sem dependência extra.
// Os imports do código usam sufixo ".js" (NodeNext); este hook reaproveita o ".ts" correspondente.
import { register } from "node:module";

const hooks = `
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (error && error.code === "ERR_MODULE_NOT_FOUND" && /^\\.{1,2}\\//.test(specifier) && specifier.endsWith(".js")) {
      return nextResolve(specifier.slice(0, -3) + ".ts", context);
    }
    throw error;
  }
}
`;

register(`data:text/javascript,${encodeURIComponent(hooks)}`, import.meta.url);
