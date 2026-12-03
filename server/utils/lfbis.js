import { eq } from 'drizzle-orm';
import lfbisFarm from '~~/server/db/schema/lfbis_farm';
import lfbisField from '~~/server/db/schema/lfbis_field';

/**
 * @param {string} lfbis
 * @returns {Promise<boolean>}
 */
export async function lfbisExists(lfbis) {
  const db = useDb();
  for (const table of [lfbisFarm, lfbisField]) {
    const [row] = await db
      .select({ lfbis: table.lfbis })
      .from(table)
      .where(eq(table.lfbis, lfbis))
      .limit(1);
    if (row) {
      return true;
    }
  }
  return false;
}
