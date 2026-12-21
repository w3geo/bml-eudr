<script setup>
import { mdiMagnify } from '@mdi/js';
import faq from '~/assets/faq.json';

const description =
  'Häufige Fragen und Antworten zur EUDR Meldung: Anmeldung, Betriebsdaten, vereinfachte Erklärung, Identifikationsnummer und technische Probleme.';
useSeoMeta({
  title: 'Häufige Fragen (FAQ)',
  description,
  ogDescription: description,
});

/** @param {string} text */
const normalize = (text) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

const categories = faq.map(({ title, items }) => ({
  title,
  items: items.map((item) => ({
    ...item,
    searchText: normalize(`${title} ${item.question} ${item.answer.replace(/<[^>]+>/g, ' ')}`),
  })),
}));

/** @type {import('vue').Ref<string|null>} */
const search = ref('');
const searchWords = computed(() =>
  normalize(search.value ?? '')
    .split(/\s+/)
    .filter(Boolean),
);
const results = computed(() =>
  categories
    .map(({ title, items }) => ({
      title,
      items: items.filter(({ searchText }) =>
        searchWords.value.every((word) => searchText.includes(word)),
      ),
    }))
    .filter(({ items }) => items.length),
);
const resultText = computed(() => {
  if (!searchWords.value.length) {
    return '';
  }
  const count = results.value.reduce((sum, { items }) => sum + items.length, 0);
  if (!count) {
    return 'Keine passenden Fragen gefunden.';
  }
  return count === 1 ? '1 Frage gefunden' : `${count} Fragen gefunden`;
});
</script>

<template>
  <v-container>
    <h1 class="text-h5 mb-4">Häufige Fragen (FAQ)</h1>
    <v-text-field
      v-model="search"
      type="search"
      label="Fragen und Antworten durchsuchen"
      :prepend-inner-icon="mdiMagnify"
      clearable
      hide-details
    />
    <div class="text-body-2 text-medium-emphasis mt-2" role="status">{{ resultText }}</div>
    <section v-for="category in results" :key="category.title" class="mt-6">
      <h2 class="text-h6 mb-2">{{ category.title }}</h2>
      <v-expansion-panels multiple>
        <v-expansion-panel
          v-for="item in category.items"
          :key="item.question"
          :value="item.question"
        >
          <h3>
            <v-expansion-panel-title class="text-body-1 font-weight-medium">
              {{ item.question }}
            </v-expansion-panel-title>
          </h3>
          <v-expansion-panel-text eager>
            <!-- eslint-disable-next-line vue/no-v-html -->
            <div class="faq-answer text-body-1" v-html="item.answer" />
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>
    </section>
    <p class="text-body-1 mt-6">
      Ihre Frage ist nicht dabei? Schreiben Sie uns an
      <a href="mailto:service.entwaldung@bmluk.gv.at" class="text-primary"
        >service.entwaldung@bmluk.gv.at</a
      >.
    </p>
  </v-container>
</template>

<style scoped>
.faq-answer :deep(:is(p, ul, ol):not(:last-child)) {
  margin-bottom: 8px;
}
.faq-answer :deep(:is(ul, ol)) {
  padding-left: 24px;
}
.faq-answer :deep(a) {
  color: rgb(var(--v-theme-primary));
}
</style>
