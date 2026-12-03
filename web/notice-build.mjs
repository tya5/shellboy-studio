import { build } from "vite";
import { checkRuntimeModules } from "./check-runtime-modules.mjs";

await build({ plugins: [checkRuntimeModules(process.cwd())] });
