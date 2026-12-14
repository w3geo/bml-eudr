<script setup>
import {
  mdiAccountEdit,
  mdiCheck,
  mdiCheckDecagram,
  mdiClose,
  mdiDeleteOutline,
  mdiHelpCircleOutline,
  mdiPlus,
  mdiUndoVariant,
} from '@mdi/js';
import { FetchError } from 'ofetch';

const { sdId } = defineProps({
  /** Existing statement to edit; a new statement is created without it. */
  sdId: { type: String, default: undefined },
});
const scope = sdId ?? 'new';
provide(STATEMENT_SCOPE, scope);

const { mdAndUp, xs } = useDisplay();
const { start, finish, clear } = useLoadingIndicator();
const { errorMessage } = useErrorMessage();
/** @type {import('vue').Ref<import('~/components/UserData.vue').default|null>} */
const userDataComplete = ref(null);

const { data: user, refresh: refetchUserData } = await useFetch('/api/users/me');
const { data: original, error: originalError } = sdId
  ? await useFetch(`/api/statements/${sdId}`)
  : { data: shallowRef(null), error: shallowRef(null) };
const originalErrorMessage = computed(
  () =>
    /** @type {{ message?: string }|undefined} */ (originalError.value?.data)?.message ||
    'Die Erklärung konnte nicht abgerufen werden. Bitte versuchen Sie es später erneut.',
);
const modifiable = computed(() => !sdId || original.value?.status === 'AVAILABLE');
/** Statements submitted before copies were kept have no contents to edit. */
const originalWithoutContents = computed(
  () => !!original.value && !('geolocationVisible' in original.value),
);
const incomplete = computed(() => !isUserDataValid(user.value, user.value?.loginProvider));

/** @type {import('vue').Ref<boolean>} */
const geolocationVisible = ref(true);

/**
 * Whether a submission is in progress. Guards against repeated clicks on the submit button,
 * each of which would otherwise create a separate statement in TRACES.
 * @type {import('vue').Ref<boolean>}
 */
const submitting = ref(false);

/** @type {import('vue').Ref<null|import('~~/shared/utils/constants').Commodity>} */
const editCommodity = ref(null);

/**
 * Template ref to the <places-form> instance. Named `placesFormRef` rather than
 * `placesForm` on purpose: a `placesForm` binding would shadow the auto-imported
 * `PlacesForm` component in the template (the compiler resolves `<places-form>`
 * to the camelCased setup binding), making the component render as `null`.
 * @type {import('vue').Ref<import('~/components/PlacesForm.vue').default|null>}
 */
const placesFormRef = ref(null);

/** @type {import('vue').Ref<boolean>} */
const confirm = ref(false);

/**
 * Commodity awaiting confirmation of its removal from the statement.
 * @type {import('vue').Ref<null|import('~~/shared/utils/constants').Commodity>}
 */
const removeCommodity = ref(null);
/**
 * Whether the commodity being edited was already in the statement when the editor was
 * opened, i.e. there is something to remove.
 */
const editCommodityInStatement = computed(
  () =>
    !!editCommodity.value &&
    Object.values(statements[editCommodity.value].snapshot.value?.quantity ?? {}).some(
      (v) => v > 0,
    ),
);

function confirmRemove() {
  if (!removeCommodity.value) {
    return;
  }
  statements[removeCommodity.value].clear();
  if (editCommodity.value === removeCommodity.value) {
    map.value = false;
  }
  removeCommodity.value = null;
}

const isAma = computed(() => user.value?.loginProvider === 'AMA');
/** Cattle are reported to AMA, so they need an LFBIS number */
const canSubmitCattle = computed(
  () => !!user.value?.lfbis && CATTLE_LOGIN_PROVIDERS.includes(user.value.loginProvider),
);
/**
 * Per-commodity statement state, created once here rather than by re-invoking
 * `useStatement()` inside computeds and handlers. The composable registers a
 * change watcher on every call, so calling it per render/evaluation accumulated
 * watchers and triggered recursive update loops.
 */
const statements =
  /** @type {Record<import('~~/shared/utils/constants').Commodity, ReturnType<typeof useStatement>>} */ (
    Object.fromEntries(
      COMMODITY_KEYS.map((key) => [key, useStatement(key, user.value?.loginProvider, scope)]),
    )
  );

if (original.value) {
  for (const key of COMMODITY_KEYS) {
    const state = statements[key];
    state.clear();
    const commodity = original.value.commodities?.find((c) => c.key === key);
    if (!commodity) {
      continue;
    }
    const hasGeometry = !!commodity.geojson?.features?.some((f) => f.geometry);
    state.quantity.value = structuredClone(commodity.quantity);
    state.geojson.value = /** @type {import('geojson').FeatureCollection} */ (
      hasGeometry ? structuredClone(commodity.geojson) : structuredClone(EMPTY_GEOJSON)
    );
    state.address.value = commodity.address ? { ...commodity.address } : null;
    state.geolocation.value = hasGeometry;
  }
  geolocationVisible.value = original.value.geolocationVisible ?? true;
}

/** @type {import('vue').Ref<boolean>} */
const confirmWithdraw = ref(false);

/**
 * Whether the map editor is shown for the commodity currently being edited:
 * true when "Geolokalisation" is selected, false for "Postanschrift". Mirrors the
 * commodity's persisted `geolocation` flag, which the dropdown in PlacesForm
 * writes directly.
 * @type {import('vue').ComputedRef<boolean>}
 */
const showMapEditor = computed(() =>
  editCommodity.value ? statements[editCommodity.value].geolocation.value : false,
);

/** @type {import('vue').WritableComputedRef<boolean>} */
const map = computed({
  get: () => !!editCommodity.value,
  set: (value) => {
    if (!value) {
      editCommodity.value = null;
    }
  },
});

/** @type {ComputedRef<Array<import('~~/server/utils/soap-traces.js').CommodityDataWithKey>>} */
const commoditiesInStatement = computed(() =>
  COMMODITY_KEYS.map((key) => ({ key, ...statements[key] })).filter((commodity) =>
    Object.values(commodity.quantity.value).some((v) => v > 0),
  ),
);

/**
 * The confidentiality checkbox only concerns drawn geolocations, not postal
 * addresses, so it's only relevant while at least one commodity in the
 * statement actually uses "Geolokalisation".
 */
const hasGeolocationCommodity = computed(() =>
  commoditiesInStatement.value.some((commodity) => unref(commodity.geolocation)),
);

/**
 * Cattle can only be recorded with an LFBIS number (RinderNET link), so the
 * "Rinder" card is not offered to users of other login providers.
 * @type {ComputedRef<Array<import('~~/server/utils/soap-traces.js').CommodityDataWithKey>>}
 */
const commoditiesToAdd = computed(() =>
  COMMODITY_KEYS.filter((key) => key !== 'rind' || canSubmitCattle.value)
    .map((key) => ({ key, ...statements[key] }))
    .filter((commodity) => !Object.values(commodity.quantity.value).some((v) => v > 0)),
);

const canSend = computed(() =>
  COMMODITY_KEYS.some((key) => Object.values(statements[key].quantity.value).some((v) => v > 0)),
);

/**
 * @param {import('~~/shared/utils/constants.js').Commodity} commodity
 */
function openEditor(commodity) {
  editCommodity.value = commodity;
  const { address, createSnapshot } = statements[commodity];
  // Pre-fill the producer address with the user's own address so the commodity
  // always carries a complete address; the postal form lets the user override
  // it. The snapshot taken right after captures the pre-fill as the editing
  // baseline, so opening the editor is not treated as an unsaved change.
  if (!address.value) {
    address.value = user.value?.address
      ? { ...user.value.address }
      : { street: '', postalCode: '', city: '' };
  }
  createSnapshot();
}

/**
 * @param {import('~~/shared/utils/constants.js').Commodity} commodity
 */
function exitPlaces(commodity) {
  const { modifiedSinceSnapshot } = statements[commodity];
  if (!modifiedSinceSnapshot.value) {
    map.value = false;
    return;
  }
  confirm.value = true;
}

/**
 * @param {import('~~/shared/utils/constants.js').Commodity} commodity
 */
function abandonChanges(commodity) {
  const { restoreSnapshot } = statements[commodity];
  restoreSnapshot();
  map.value = false;
  confirm.value = false;
}

async function completeUserData() {
  if (!(await userDataComplete.value?.validate())) {
    return;
  }
  if (await userDataComplete.value?.save()) {
    await refetchUserData();
  }
}

async function submit() {
  if (submitting.value) {
    return;
  }
  submitting.value = true;
  try {
    start();
    await $fetch(sdId ? `/api/statements/${sdId}` : '/api/statements', {
      method: sdId ? 'PUT' : 'POST',
      body: JSON.stringify({
        commodities: COMMODITY_KEYS.map((key) => ({
          key,
          quantity: statements[key].quantity.value,
          geojson: statements[key].geojson.value,
          address: statements[key].address.value,
          geolocation: statements[key].geolocation.value,
        })).filter((commodity) => Object.values(commodity.quantity).some((v) => v > 0)),
        geolocationVisible: hasGeolocationCommodity.value ? geolocationVisible.value : false,
      }),
    });
    await new Promise((r) => setTimeout(r, 1000));
    for (const key of COMMODITY_KEYS) {
      statements[key].clear();
    }
    useRouter().push('/account');
  } catch (error) {
    console.error('Failed to submit statement', error);
    // Without a message from our server (e.g. a gateway timeout), the submission may still be
    // in progress or may have succeeded.
    errorMessage.value =
      (error instanceof FetchError && error.data?.message) ||
      (sdId
        ? 'Die Änderungen konnten nicht übermittelt werden. Möglicherweise wurden sie trotzdem übernommen. Bitte prüfen Sie unter „Mein Konto“ — „Meine Identifikationsnummern“ die Version der Erklärung, bevor Sie es erneut versuchen.'
        : 'Die Erklärung konnte nicht übermittelt werden. Möglicherweise wurde sie trotzdem erstellt. Bitte prüfen Sie unter „Mein Konto“ — „Meine Identifikationsnummern“, ob sie dort aufscheint, bevor Sie es erneut versuchen.');
  } finally {
    finish();
    clear();
    submitting.value = false;
  }
}

async function withdraw() {
  if (submitting.value || !sdId) {
    return;
  }
  submitting.value = true;
  confirmWithdraw.value = false;
  try {
    start();
    await $fetch(`/api/statements/${sdId}`, { method: 'DELETE' });
    for (const key of COMMODITY_KEYS) {
      statements[key].clear();
    }
    useRouter().push('/account');
  } catch (error) {
    console.error('Failed to withdraw statement', error);
    errorMessage.value =
      (error instanceof FetchError && error.data?.message) ||
      'Die Erklärung konnte nicht zurückgezogen werden. Möglicherweise wurde sie trotzdem zurückgezogen. Bitte prüfen Sie unter „Mein Konto“ — „Meine Identifikationsnummern“, ob sie dort noch aufscheint, bevor Sie es erneut versuchen.';
  } finally {
    finish();
    clear();
    submitting.value = false;
  }
}

async function validate() {
  if (!editCommodity.value) {
    return true;
  }
  // PlacesForm shows its errors inline: a missing quantity, and in "Postanschrift"
  // mode the postal fields and MFA confirmation.
  if (placesFormRef.value && !(await placesFormRef.value.validate())) {
    return;
  }
  map.value = false;
}
</script>

<template>
  <v-dialog v-model="confirm" max-width="400" aria-label="Änderungen verwerfen">
    <v-card v-if="editCommodity">
      <v-card-text>Änderungen werden nicht gespeichert. Möchten Sie fortfahren?</v-card-text>
      <v-card-actions>
        <v-btn @click="confirm = false"> Nein </v-btn>
        <v-btn @click="abandonChanges(editCommodity)"> Ja </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog
    :model-value="!!removeCommodity"
    max-width="400"
    aria-label="Aus der Erklärung entfernen"
    @update:model-value="removeCommodity = null"
  >
    <v-card v-if="removeCommodity">
      <v-card-text>
        {{ COMMODITIES[removeCommodity].title }} aus der Erklärung entfernen? Das bedeutet, dass Sie
        künftig {{ COMMODITIES[removeCommodity].title }} nicht mehr in Verkehr bringen möchten.
      </v-card-text>
      <v-card-actions>
        <v-btn @click="removeCommodity = null"> Abbrechen </v-btn>
        <v-btn color="error" @click="confirmRemove"> Entfernen </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog v-model="confirmWithdraw" max-width="400" aria-label="Erklärung widerrufen">
    <v-card>
      <v-card-text>
        Erklärung {{ original?.referenceNumber }} widerrufen? Wenn Sie nur die Mengen ändern
        möchten, verwenden Sie bitte die Änderungsfunktion. Eine Widerrufung ist nur vorgesehen,
        wenn Sie künftig keine der in der Erklärung angegebenen Rohstoffe mehr in Verkehr bringen
        möchten.
      </v-card-text>
      <v-card-actions>
        <v-btn @click="confirmWithdraw = false"> Abbrechen </v-btn>
        <v-btn color="error" @click="withdraw"> Widerrufen </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog
    v-model="map"
    fullscreen
    :aria-label="editCommodity ? COMMODITIES[editCommodity].title : undefined"
  >
    <v-card v-if="editCommodity" class="h-100">
      <v-toolbar>
        <v-btn :icon="mdiClose" aria-label="Schließen" @click="exitPlaces(editCommodity)"></v-btn>

        <v-app-bar-title>{{ COMMODITIES[editCommodity].title }}</v-app-bar-title>

        <action-tooltip v-if="editCommodityInStatement" text="Aus der Erklärung entfernen">
          <template #activator="{ props: on }">
            <v-btn :icon="mdiDeleteOutline" v-bind="on" @click="removeCommodity = editCommodity" />
          </template>
        </action-tooltip>

        <v-btn
          :icon="mdiCheck"
          :commodity="editCommodity"
          aria-label="Übernehmen"
          @click="validate"
        ></v-btn>
      </v-toolbar>
      <places-form ref="placesFormRef" :commodity="editCommodity" :is-ama="isAma" />
      <places-map
        v-if="showMapEditor"
        style="flex: 1 1 0; min-height: 0"
        :commodity="editCommodity"
        :address="user?.address || undefined"
      />
    </v-card>
  </v-dialog>

  <v-container>
    <v-row>
      <v-col v-if="sdId && !modifiable" cols="12">
        <v-card>
          <v-card-title>Vereinfachte Erklärung ändern</v-card-title>
          <v-card-text class="text-body-1">
            <template v-if="originalError">{{ originalErrorMessage }}</template>
            <template v-else>
              Diese Erklärung kann derzeit nicht geändert werden. Das ist nur möglich, solange ihr
              Status „{{ STATUS_LABELS.AVAILABLE }}“ ist.
            </template>
          </v-card-text>
          <v-card-actions>
            <v-btn to="/account">Zurück</v-btn>
          </v-card-actions>
        </v-card>
      </v-col>
      <v-col v-else cols="12">
        <v-card v-if="incomplete">
          <v-card-title>Vereinfachte Erklärung</v-card-title>
          <v-card-text class="text-body-1">
            <v-alert color="primary" :icon="mdiAccountEdit">
              Vervollständigen Sie bitte Ihr Profil, um fortzufahren.
            </v-alert>
          </v-card-text>
          <v-card-text>
            <UserData ref="userDataComplete" editable />
          </v-card-text>
          <v-card-actions>
            <v-btn color="primary" @click="completeUserData"> Speichern </v-btn>
          </v-card-actions>
        </v-card>
        <v-card v-if="!incomplete">
          <v-card-title>
            {{ sdId ? 'Vereinfachte Erklärung ändern' : 'Vereinfachte Erklärung' }}
          </v-card-title>
          <v-card-subtitle v-if="original">
            Identifikationsnummer {{ original.referenceNumber }}
            <template v-if="(original.version ?? 1) > 1"> (v{{ original.version }})</template>
          </v-card-subtitle>
          <v-card-text v-if="originalWithoutContents">
            <v-alert type="info" variant="tonal">
              Für diese Erklärung sind keine Details gespeichert. Bitte geben Sie alle Rohstoffe
              erneut an. Sie ersetzen die bisherigen Angaben.
            </v-alert>
          </v-card-text>
          <v-card-text v-if="canSend">
            <!-- Read-only: Betriebsdaten are edited and saved under "Mein Konto" -->
            <UserData />
            <v-row class="mt-2">
              <v-col
                v-for="item in commoditiesInStatement"
                :key="item.key"
                :cols="mdAndUp ? 4 : xs ? 12 : 6"
              >
                <CommodityCard :item="item" @open-editor="openEditor" />
              </v-col>
              <!-- An empty placeholder rather than full "Hinzufügen" cards, so the remaining
                   commodities don't look like part of the statement. -->
              <v-col v-if="commoditiesToAdd.length" :cols="mdAndUp ? 4 : xs ? 12 : 6">
                <!-- Centered over the box, so the choices appear where the "+" was. -->
                <v-menu location="center">
                  <template #activator="{ props: menu }">
                    <v-card
                      class="add-commodity d-flex align-center justify-center h-100"
                      variant="text"
                      min-height="180"
                      aria-label="Weiteren Rohstoff hinzufügen"
                      v-bind="menu"
                    >
                      <v-icon :icon="mdiPlus" size="50" />
                    </v-card>
                  </template>
                  <v-list>
                    <v-list-item
                      v-for="item in commoditiesToAdd"
                      :key="item.key"
                      :prepend-icon="COMMODITIES[item.key].icon"
                      :title="COMMODITIES[item.key].title"
                      @click="openEditor(item.key)"
                    />
                  </v-list>
                </v-menu>
              </v-col>
            </v-row>
            <v-divider class="mt-6" />
            <v-checkbox
              v-if="hasGeolocationCommodity"
              v-model="geolocationVisible"
              class="checkbox-with-help mt-4"
              hide-details
              density="compact"
            >
              <template #label>
                <div class="checkbox-with-help__text ml-1 text-body-2">
                  Einsicht in die Erzeugungsorte erlauben
                </div>
                <v-tooltip max-width="400" open-on-click :open-on-hover="false">
                  <template #activator="{ props }">
                    <v-btn
                      class="checkbox-with-help__help"
                      flat
                      :icon="mdiHelpCircleOutline"
                      aria-label="Hilfe"
                      size="x-small"
                      v-bind="props"
                    ></v-btn>
                  </template>
                  <div>
                    Wenn aktiviert, können alle, die die Identifikations- und Prüfnummer dieser
                    Erklärung kennen, die Erzeugungsorte im EU-Informationssystem einsehen. Das sind
                    üblicherweise Ihre Abnehmer; diese können die Nummern jedoch weitergeben. Wenn
                    nicht aktiviert, werden die Erzeugungsorte als vertraulich behandelt und nicht
                    weitergegeben. Auf die übrigen Angaben der Erklärung und auf die Einsicht durch
                    die Behörden hat diese Einstellung keinen Einfluss.
                  </div>
                </v-tooltip>
              </template>
            </v-checkbox>
            <div class="text-body-1 mt-4">
              Hiermit beauftrage ich das Bundesministerium für Land- und Forstwirtschaft, Klima- und
              Umweltschutz, Regionen und Wasserwirtschaft (BMLUK), für mich als Bevollmächtigter im
              Sinne von Artikel 2 Ziffer 22 in Verbindung mit Artikel 6 der Verordnung (EU)
              2023/1115 aufzutreten und die von mir erstellte vereinfachte Erklärung an das
              Informationssystem gemäß Artikel 33 dieser Verordnung zu übermitteln. Ich bestätige,
              die alleinige Verantwortung für den Inhalt der vereinfachten Erklärung zu übernehmen.
            </div>
            <div class="text-body-1 mt-4">
              Durch Übermittlung dieser vereinfachten Erklärung für Kleinst- oder
              Kleinprimärerzeuger bestätige ich, dass ich die Sorgfaltspflicht gemäß der Verordnung
              (EU) 2023/1115 in Bezug auf die relevanten Erzeugnisse, die ich in Verkehr bringe oder
              ausführe, erfülle, und dass ich diese Erzeugnisse nur dann in Verkehr bringe oder
              ausführe, wenn kein oder lediglich ein vernachlässigbares Risiko dahingehend
              festgestellt wurde, dass die relevanten Erzeugnisse gegen Artikel 3 Buchstaben a oder
              b dieser Verordnung verstoßen.
            </div>
          </v-card-text>
          <v-card-actions v-if="canSend || sdId" class="flex-wrap">
            <v-btn
              v-if="canSend"
              :prepend-icon="mdiCheckDecagram"
              color="primary"
              :loading="submitting"
              :disabled="submitting"
              @click="submit"
            >
              Bestätigen und übermitteln
            </v-btn>
            <template v-if="sdId">
              <v-btn to="/account" :disabled="submitting">Abbrechen</v-btn>
              <v-spacer />
              <v-btn
                :prepend-icon="mdiUndoVariant"
                color="error"
                :disabled="submitting"
                @click="confirmWithdraw = true"
              >
                Erklärung widerrufen
              </v-btn>
            </template>
          </v-card-actions>
        </v-card>
      </v-col>
      <!-- Nothing added yet: the heading card stays on its own, with the cards below it. -->
      <template v-if="!incomplete && !canSend && modifiable">
        <v-col v-for="item in commoditiesToAdd" :key="item.key" :cols="mdAndUp ? 4 : xs ? 12 : 6">
          <CommodityCard :item="item" @open-editor="openEditor" />
        </v-col>
      </template>
    </v-row>
  </v-container>
</template>

<style scoped>
.fill-width {
  width: 100%;
}
.add-commodity {
  border: 2px dashed rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}
</style>
