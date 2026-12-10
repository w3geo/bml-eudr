import { eq } from 'drizzle-orm';
import lfbisTable from '~~/server/db/schema/lfbis';

/**
 * @param {string} lfbis
 * @returns {Promise<boolean>}
 */
export async function lfbisExists(lfbis) {
  const [row] = await useDb()
    .select({ lfbis: lfbisTable.lfbis })
    .from(lfbisTable)
    .where(eq(lfbisTable.lfbis, lfbis))
    .limit(1);
  return !!row;
}
