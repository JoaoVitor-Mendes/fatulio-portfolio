import { defaultExtract, main } from "./main.js";
import { createTtyPrompter } from "./prompt.js";

const code = await main(process.argv.slice(2), {
  stdout: (l) => process.stdout.write(`${l}\n`),
  stderr: (l) => process.stderr.write(`${l}\n`),
  prompter: createTtyPrompter(),
  extract: defaultExtract,
});
process.exitCode = code;
