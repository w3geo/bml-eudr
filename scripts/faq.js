#!/usr/bin/env node

import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import fs from 'fs';
import path from 'path';
import mammoth from 'mammoth';
import { parseFaqHtml } from './lib/faq-html.js';

const argv = yargs(hideBin(process.argv))
  .option('in', {
    alias: 'i',
    type: 'string',
    describe: 'Path to the FAQ Word document (.docx)',
    demandOption: true,
  })
  .option('out', {
    alias: 'o',
    type: 'string',
    describe: 'Filename to output the FAQ JSON to',
    default: path.join(import.meta.dirname, '..', 'app', 'assets', 'faq.json'),
  })
  .help()
  .parseSync();

const { value: html, messages } = await mammoth.convertToHtml(
  { path: path.resolve(argv.in) },
  { styleMap: ["p[style-name='Title'] => !"] },
);
for (const { type, message } of messages) {
  console.warn(`${type}: ${message}`);
}

const faq = parseFaqHtml(html);
fs.writeFileSync(path.resolve(argv.out), `${JSON.stringify(faq, null, 2)}\n`);
const count = faq.reduce((sum, { items }) => sum + items.length, 0);
console.log(`${count} questions in ${faq.length} categories written to ${argv.out}`);
