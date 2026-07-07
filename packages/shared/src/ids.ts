import { uuidv7 } from "uuidv7";

/** Time-ordered uuid v7 — the ID type for all SavdoOS entities (DATA-MODEL.md). */
export function newId(): string {
  return uuidv7();
}
