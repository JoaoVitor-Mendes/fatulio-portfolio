import { authDirectory } from "../config/local.js";
import { passwordSchema, setPassword } from "./credentials.js";
import { hiddenPasswords } from "./prompt.js";
import { productionConfig } from "../config/production.js";

try {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["setup", "reset"].includes(args[0]!)) throw new Error();
  const directory = process.env.FATULIO_MODE === "production" ? (await productionConfig()).auth.directory : authDirectory;
  if (process.env.FATULIO_MODE && process.env.FATULIO_MODE !== "production") throw new Error();
  const entered = await hiddenPasswords(["Nova senha (12 a 256 caracteres): ", "Confirme a senha: "]);
  let password = entered[0]!, confirmation = entered[1]!;
  entered.fill("");
  if (!passwordSchema.safeParse(password).success || password !== confirmation) throw new Error();
  try { await setPassword(directory, password, args[0] === "reset"); }
  finally { password = ""; confirmation = ""; }
  process.stdout.write("Senha configurada. Sessões anteriores revogadas. Reinicie a instância autenticada correspondente.\n");
} catch {
  process.stderr.write("Não foi possível configurar a senha. Use terminal interativo, confirme 12 a 256 caracteres; setup exige ausência de credencial e reset exige credencial válida.\n");
  process.exitCode = 1;
}
