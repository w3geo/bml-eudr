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
    describe: 'Path to the input CSV file (LFBIS Stammdaten, with a "bnr" column)',
    demandOption: true,
  })
  .option('out', {
    alias: 'o',
    type: 'string',
    describe: 'Filename to output the result SQL to',
    demandOption: true,
  })
  .help().argv;

const inputPath = path.resolve(argv.in);
const outputPath = path.resolve(argv.out);

/** @param {string} line */
const parseLine = (line) => line.split(';').map((value) => value.replace(/^"|"$/g, '').trim());

const numbers = new Set();
let bnrIndex = -1;
let statusIndex = -1;
let skipped = 0;

const rl = readline.createInterface({
  input: fs.createReadStream(inputPath),
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const values = parseLine(line);
  if (bnrIndex === -1) {
    bnrIndex = values.indexOf('bnr');
    statusIndex = values.indexOf('status');
    if (bnrIndex === -1 || statusIndex === -1) {
      throw new Error('Header needs "bnr" and "status" columns');
    }
    return;
  }
  if (values[statusIndex] !== 'Aktiv') {
    return;
  }
  const bnr = values[bnrIndex];
  if (/^\d{1,10}$/.test(bnr)) {
    numbers.add(bnr);
  } else if (line.trim()) {
    skipped++;
  }
});

rl.on('close', async () => {
  const rows = [...numbers].map((bnr) => [bnr]);
  await writeTableSql(outputPath, {
    table: 'lfbis',
    columns: [['lfbis', 'varchar(10) NOT NULL']],
    primaryKey: 'lfbis',
    rows,
  });
  console.log(`${rows.length} LFBIS numbers written to ${outputPath}`);
  if (skipped) {
    console.warn(`${skipped} lines skipped because of an invalid bnr`);
  }
});
