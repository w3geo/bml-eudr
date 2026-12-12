<script setup>
import { FetchError } from 'ofetch';

const { errorMessage } = useErrorMessage();
const logout = useLogout();
const deleteDialog = ref(false);
const deleting = ref(false);

async function deleteAccount() {
  deleting.value = true;
  try {
    await $fetch('/api/users/me', { method: 'DELETE' });
    deleteDialog.value = false;
    await logout();
  } catch (error) {
    errorMessage.value =
      (error instanceof FetchError && error.data?.message) ||
      'Das Konto konnte nicht gelöscht werden. Bitte versuchen Sie es später erneut.';
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <v-dialog
    v-model="deleteDialog"
    max-width="560"
    :persistent="deleting"
    scrollable
    aria-label="Konto löschen"
  >
    <template #activator="{ props }">
      <button
        type="button"
        v-bind="props"
        class="delete-account-link text-primary text-decoration-underline"
        aria-label="Konto hier löschen"
      >
        hier löschen
      </button>
    </template>
    <v-card title="Konto löschen?">
      <v-card-text>
        <p class="mb-3">
          Gelöscht werden die in dieser Applikation gespeicherten Angaben zum Betrieb und die
          gespeicherten Kopien Ihrer vereinfachten Erklärungen mit Rohstoffen/Erzeugnissen, Mengen
          und Erzeugungsorten. Anschließend werden Sie abgemeldet.
        </p>
        <p class="mb-3">
          Ihre vereinfachten Erklärungen bleiben im EU-Informationssystem TRACES gültig und werden
          nicht zurückgezogen. Wenn Sie sich später mit derselben Anmeldeart wieder anmelden, werden
          sie unter „Meine Identifikationsnummern“ wieder angezeigt, allerdings ohne Details.
        </p>
        <p>
          Noch ausständige Übermittlungen von Rinderzahlen an die AMA sind von der Löschung nicht
          betroffen.
        </p>
      </v-card-text>
      <v-card-actions>
        <v-btn :disabled="deleting" @click="deleteDialog = false">Abbrechen</v-btn>
        <v-btn color="error" :loading="deleting" @click="deleteAccount">Konto löschen</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.delete-account-link {
  font: inherit;
  vertical-align: baseline;
}
</style>
