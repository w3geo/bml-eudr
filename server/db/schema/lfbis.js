import { pgTable, varchar } from 'drizzle-orm/pg-core';

const lfbis = pgTable('lfbis', {
  lfbis: varchar({ length: 10 }).primaryKey(),
});

/** @typedef {import('drizzle-orm').InferSelectModel<lfbis>} Lfbis */

export default lfbis;
