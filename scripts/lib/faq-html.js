/**
 * @typedef {{ question: string, answer: string }} FaqItem `answer` is HTML
 * @typedef {{ title: string, items: FaqItem[] }} FaqCategory
 */

/** @param {string} html */
const toText = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** @param {string} html */
const cleanAnswer = (html) =>
  html
    .replace(/<a id="[^"]*"><\/a>/g, '')
    .replace(/\s+(?=<\/(?:p|li)>)/g, '')
    .trim();

/**
 * Categories are `<h1>`, questions `<h2>`, and everything up to the next heading is the answer.
 * @param {string} html
 * @returns {FaqCategory[]}
 */
export function parseFaqHtml(html) {
  const [intro, ...categories] = html.split('<h1>');
  if (toText(intro)) {
    throw new Error(`Text before the first category: "${toText(intro).slice(0, 80)}"`);
  }
  if (!categories.length) {
    throw new Error('No categories (heading 1) found');
  }
  return categories.map((category) => {
    const [heading, ...questions] = category.split('<h2>');
    const [titleHtml, rest] = heading.split('</h1>');
    const title = toText(titleHtml);
    if (!title) {
      throw new Error('Empty category heading (heading 1)');
    }
    if (toText(rest)) {
      throw new Error(`Text without a question in category "${title}"`);
    }
    if (!questions.length) {
      throw new Error(`No questions (heading 2) in category "${title}"`);
    }
    const items = questions.map((item) => {
      const [questionHtml, answerHtml] = item.split('</h2>');
      const question = toText(questionHtml);
      const answer = cleanAnswer(answerHtml);
      if (!question || !toText(answer)) {
        throw new Error(`Question or answer missing in category "${title}": "${question}"`);
      }
      return { question, answer };
    });
    return { title, items };
  });
}
