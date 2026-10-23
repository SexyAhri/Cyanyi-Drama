import { config } from "dotenv";
config({ path: ".env.local" });
import { writeFile } from "node:fs/promises";
import { prisma } from "../lib/server/prisma";
import { applyCatalogMigration, previewCatalogMigration } from "../lib/model-catalog/migration";

async function main() {
  const preview = await previewCatalogMigration();
  const outputIndex = process.argv.indexOf("--out");
  if (outputIndex >= 0) await writeFile(process.argv[outputIndex + 1], JSON.stringify(preview, null, 2));
  const applyIndex = process.argv.indexOf("--apply");
  if (applyIndex >= 0) {
    const hash = process.argv[applyIndex + 1];
    if (!hash || hash.startsWith("--")) throw new Error("--apply requires the reviewed preview's stateHash");
    console.log(JSON.stringify(await applyCatalogMigration(hash), null, 2));
  } else console.log(JSON.stringify(preview, null, 2));
}
main().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exitCode = 1; });
