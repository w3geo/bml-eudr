import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFaqHtml } from '../scripts/lib/faq-html.js';

test('splits headings into categories and questions', () => {
  assert.deepEqual(
    parseFaqHtml(
      '<h1><a id="_Toc1"></a>1. A &amp; B</h1><h2>Eins?</h2><p>Ja. </p><ul><li>x </li></ul>' +
        '<h2>Zwei?</h2><p><a href="https://example.com">Link</a></p><h1>2. C</h1><h2>Drei?</h2><p>Nein.</p>',
    ),
    [
      {
        title: '1. A & B',
        items: [
          { question: 'Eins?', answer: '<p>Ja.</p><ul><li>x</li></ul>' },
          { question: 'Zwei?', answer: '<p><a href="https://example.com">Link</a></p>' },
        ],
      },
      { title: '2. C', items: [{ question: 'Drei?', answer: '<p>Nein.</p>' }] },
    ],
  );
});

test('rejects content that would get lost', () => {
  assert.throws(() => parseFaqHtml('<p>Kein Titel</p>'), /before the first category/);
  assert.throws(() => parseFaqHtml(''), /No categories/);
  assert.throws(
    () => parseFaqHtml('<h1>A</h1><p>Text</p><h2>Q</h2><p>A</p>'),
    /without a question/,
  );
  assert.throws(() => parseFaqHtml('<h1>A</h1>'), /No questions/);
  assert.throws(() => parseFaqHtml('<h1>A</h1><h2>Q</h2>'), /answer missing/);
});
