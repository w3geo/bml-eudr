#!/usr/bin/env node

import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { writeTableSql } from './lib/table-sql.js';

const argv = yargs(hideBin(process.argv))
  .option('in', {
    alias: 'i',
    type: 'string',
    describe: 'Path to the input CSV file',
    demandOption: true,
  })
  .option('out', {
    alias: 'o',
    type: 'string',
    describe: 'Filename to output the result SQL to',
    demandOption: true,
  })
  .option('table', {
    alias: 't',
    type: 'string',
    choices: ['lfbis_farm', 'lfbis_field'],
    describe: 'Table to replace the contents of',
    demandOption: true,
  })
  .help().argv;

const inputPath = path.resolve(argv.in);
const outputPath = path.resolve(argv.out);
const table = argv.table;

const lfbisMap = new Map();
let skipped = 0;

/**
 * @param {string} lfbis
 * @param {string} localId
 */
function add(lfbis, localId) {
  if (/^\d{1,10}$/.test(lfbis) && /^[\w.-]{1,25}$/.test(localId)) {
    lfbisMap.set(`${lfbis}|${localId}`, { lfbis, localId });
  } else {
    skipped++;
  }
}

const rl = readline.createInterface({
  input: fs.createReadStream(inputPath),
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const [inspirePath, lfbisPrimary, lfbisSecondary] = line.split(',').map((v) => v?.trim());
  const parts = inspirePath.split('/');
  const localId = parts[parts.length - 2];

  if (lfbisPrimary) {
    add(lfbisPrimary, localId);
  }
  if (lfbisSecondary) {
    add(lfbisSecondary, localId);
  }
});

const INDEXES = {
  lfbis_farm: 'lfbisFarm_lfbis',
  lfbis_field: 'lfbisField_lfbis',
};

rl.on('close', async () => {
  const rows = [...lfbisMap.values()].map(({ lfbis, localId }) => [lfbis, localId]);
  await writeTableSql(outputPath, {
    table,
    columns: [
      ['lfbis', 'varchar(10) NOT NULL'],
      ['localId', 'varchar(25) NOT NULL'],
    ],
    indexes: [[INDEXES[table], 'lfbis']],
    rows,
  });
  console.log(`${rows.length} rows for ${table} written to ${outputPath}`);
  if (skipped) {
    console.warn(`${skipped} entries skipped because of an invalid LFBIS number or localId`);
  }
});
