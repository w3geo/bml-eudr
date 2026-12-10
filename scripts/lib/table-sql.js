import fs from 'fs';

const BATCH_SIZE = 10000;

/**
 * Writes SQL that replaces `table` with one containing `rows`, in a single transaction. The new
 * table gets the old table's owner.
 * @param {string} outputPath
 * @param {Object} options
 * @param {string} options.table
 * @param {Array<[string, string]>} options.columns Column name and type, e.g. `['lfbis', 'varchar(10) NOT NULL']`
 * @param {string} [options.primaryKey] Column of the primary key
 * @param {Array<[string, string]>} [options.indexes] Index name and column
 * @param {Array<Array<string>>} options.rows Values must not contain single quotes
 * @returns {Promise<void>}
 */
export function writeTableSql(outputPath, { table, columns, primaryKey, indexes = [], rows }) {
  const out = fs.createWriteStream(outputPath);
  const columnList = columns.map(([name]) => `"${name}"`).join(', ');
  const columnDefs = columns.map(([name, type]) => `"${name}" ${type}`).join(', ');

  out.write('BEGIN;\n');
  // The app's database user must keep owning the table, also when the import runs as another user
  out.write(`DO $$
DECLARE owner name;
BEGIN
  SELECT tableowner INTO owner FROM pg_tables WHERE schemaname = current_schema() AND tablename = '${table}';
  DROP TABLE IF EXISTS "${table}";
  CREATE TABLE "${table}" (${columnDefs});
  IF owner IS NOT NULL THEN
    EXECUTE format('ALTER TABLE %I OWNER TO %I', '${table}', owner);
  END IF;
END $$;
`);
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const values = rows
      .slice(i, i + BATCH_SIZE)
      .map((row) => `(${row.map((value) => `'${value}'`).join(',')})`)
      .join(',');
    out.write(`INSERT INTO "${table}" (${columnList}) VALUES ${values};\n`);
  }
  if (primaryKey) {
    out.write(`ALTER TABLE "${table}" ADD PRIMARY KEY ("${primaryKey}");\n`);
  }
  for (const [name, column] of indexes) {
    out.write(`CREATE INDEX "${name}" ON "${table}" USING btree ("${column}");\n`);
  }
  out.write('COMMIT;\n');
  out.end();
  return new Promise((resolve, reject) => {
    out.on('finish', resolve);
    out.on('error', reject);
  });
}
