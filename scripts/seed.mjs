import { loadSeed } from "../lib/store.js";

const url = process.env.DATABASE_URL?.trim() ?? "";
if (url === "") {
  console.log("seed: nothing to do");
  process.exit(0);
}

const result = await loadSeed();
console.log(`seed: ${result.pins} pins as of ${result.asOf}`);
