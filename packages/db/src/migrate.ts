import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "postgres://savdo:savdo_local@localhost:5433/savdoos";
const sql = postgres(url, { max: 1, onnotice: () => {} });

await migrate(drizzle(sql), { migrationsFolder: new URL("../drizzle", import.meta.url).pathname });
console.log("Migrations applied.");
await sql.end();
