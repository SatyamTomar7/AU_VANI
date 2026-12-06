import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { postgres } from "./postgres";

async function migrate(): Promise<void> {
  const migrationsDirectory = path.join(__dirname, "migrations");
  const migrationFiles = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith(".sql"))
    .sort();

  for (const file of migrationFiles) {
    const migration = await readFile(path.join(migrationsDirectory, file), "utf8");
    await postgres.query(migration);
    console.log(`Applied migration ${file}`);
  }
}

migrate()
  .catch((error: unknown) => {
    console.error("Database migration failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await postgres.end();
  });
