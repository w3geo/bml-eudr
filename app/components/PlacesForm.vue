<script setup>
import { mdiEyeOutline, mdiHelpCircleOutline } from '@mdi/js';

const props = defineProps({
  commodity: {
    type: /** @type {import('vue').PropType<import('~~/shared/utils/constants.js').Commodity>} */ (
      String
    ),
    required: true,
  },
  isAma: Boolean,
});

const { xs } = useDisplay();
// The statement page has already created the state, including the default location type
const { geojson, quantity, address, geolocation } = useStatement(props.commodity);

/** Soja and cattle producers with an AMA login register their fields via MFA, so
 * they get the "confirm all fields are in AMA/MFA" checkbox and the map preview
 * button. */
const isAmaFields = computed(
  () => props.isAma && (props.commodity === 'sojabohnen' || props.commodity === 'rind'),
);
/** Label of the "confirm all fields are in AMA/MFA" checkbox. */
const mfaConfirmationText = computed(() =>
  props.commodity === 'rind'
    ? 'Sämtliche Grünland- bzw. Ackerflächen, auf denen meine Rinder gehalten werden, wurden mittels Mehrfachantrag und Almauftriebsmeldung korrekt erfasst und sind im System der AMA ersichtlich.'
    : 'Sämtliche Ackerflächen, auf denen ich Soja erzeuge, wurden mittels Mehrfachantrag korrekt erfasst und sind im System der AMA ersichtlich.',
);
/** For cattle, the map preview only shows the fields of the main farm. */
const isAmaRind = computed(() => props.isAma && props.commodity === 'rind');

const form = ref();
const mfaConfirmed = ref(false);
const showFieldsMap = ref(false);
/** Set on validation when no quantity was entered or one is negative; cleared as
 * soon as one changes. */
const quantityError = ref('');

watch(quantity, () => (quantityError.value = ''), { deep: true });

/**
 * Validate the visible fields (at least one quantity, none negative, and the postal
 * address when "Postanschrift" is selected). Exposed so the editor's confirm action
 * can block on it.
 * @returns {Promise<boolean>}
 */
async function validate() {
  const values = Object.values(quantity.value);
  quantityError.value = values.some((v) => v < 0)
    ? 'Mengen dürfen nicht negativ sein.'
    : !values.some((v) => v > 0)
      ? 'Zumindest für ein(en) Rohstoff/Erzeugnis muss eine Menge angegeben werden.'
      : commodityData.units === 'Stk.' && values.some((v) => !Number.isInteger(v || 0))
        ? 'Stückzahlen müssen ganze Zahlen sein.'
        : '';
  const { valid } = await form.value.validate();
  return valid && !quantityError.value;
}

defineExpose({ validate });

const area = computed(() => calculateAreaFromGeoJSON(geojson.value));

const commodityData = COMMODITIES[props.commodity];
const yieldPerHectare = ref(commodityData.yieldPerHectare);

for (const hsCode of commodityData.hsHeadings) {
  if (!quantity.value[hsCode]) {
    quantity.value[hsCode] = 0;
  }
}

watch(area, (value) => {
  if (yieldPerHectare.value && commodityData.hsHeadings.length) {
    for (const hsHeading of commodityData.hsHeadings) {
      if (quantity.value[hsHeading] === undefined) {
        continue;
      }
      quantity.value[hsHeading] = toPrecision(value * yieldPerHectare.value, 0);
    }
  }
});

watch(yieldPerHectare, (value) => {
  if (value && commodityData.hsHeadings.length) {
    commodityData.yieldPerHectare = value;
    for (const hsHeading of commodityData.hsHeadings) {
      if (quantity.value[hsHeading] === undefined) {
        continue;
      }
      quantity.value[hsHeading] = toPrecision(area.value * value, 0);
    }
  }
});
</script>

<template>
  <v-container fluid :class="xs ? 'pa-2' : undefined">
    <v-form ref="form" validate-on="submit lazy">
      <v-row no-gutters>
        <v-col
          cols="12"
          lg="6"
          class="d-flex align-center flex-nowrap"
          :class="xs ? 'ga-2' : 'ga-4'"
        >
          <template v-for="hs in commodityData.hsHeadings" :key="hs">
            <v-text-field
              v-model.number="quantity[hs]"
              class="quantity-field"
              density="compact"
              variant="outlined"
              hide-details
              :error="!!quantityError"
              type="number"
              min="0"
              :step="commodityData.units === 'Stk.' ? 1 : undefined"
              :label="HS_HEADING[hs]"
              :suffix="COMMODITIES[commodity]?.displayUnits ?? COMMODITIES[commodity]?.units"
            ></v-text-field>
            <v-tooltip
              v-if="commodityData.hints?.[hs]"
              max-width="300"
              open-on-click
              :open-on-hover="false"
              location="top"
              pa-0
            >
              <template #activator="{ props: activatorProps }">
                <v-btn
                  class="flex-grow-0 flex-shrink-0"
                  :class="xs ? 'ms-n1' : 'ms-n3'"
                  flat
                  :icon="mdiHelpCircleOutline"
                  aria-label="Hilfe"
                  size="x-small"
                  density="comfortable"
                  v-bind="activatorProps"
                ></v-btn>
              </template>
              <div>{{ commodityData.hints[hs] }}</div>
            </v-tooltip>
          </template>
          <v-select
            v-model="geolocation"
            class="select-field"
            :items="[
              { title: 'Postanschrift', value: false },
              { title: 'Geolokalisation', value: true },
            ]"
            label="Lokalisierung"
            density="compact"
            variant="outlined"
            hide-details
          />
          <v-text-field
            v-if="geolocation && yieldPerHectare !== undefined"
            v-model.number="yieldPerHectare"
            class="yield-field"
            label="Ertrag/ha"
            :suffix="COMMODITIES[commodity]?.displayUnits ?? COMMODITIES[commodity]?.units"
            density="compact"
            variant="plain"
            type="number"
            hide-details
          ></v-text-field>
          <v-sheet v-if="geolocation" class="stats text-no-wrap text-caption">
            {{ geojson.features.length }} Ort{{ geojson.features.length === 1 ? '' : 'e' }}<br />{{
              area.toLocaleString('de-AT')
            }}
            ha
          </v-sheet>
        </v-col>
      </v-row>
      <!-- One message for all quantity fields (Holz has two), rather than one per field. -->
      <div v-if="quantityError" class="text-error text-caption mt-1 px-4">
        {{ quantityError }}
      </div>
      <v-row v-if="!geolocation && address" no-gutters class="mt-8">
        <v-col cols="12" lg="6">
          <v-checkbox
            v-if="isAmaFields"
            v-model="mfaConfirmed"
            density="compact"
            hide-details="auto"
            class="checkbox-with-help mb-4"
            :rules="[(v) => !!v || 'Bitte bestätigen Sie diese Angabe']"
          >
            <template #label>
              <div class="checkbox-with-help__text ml-1 text-body-2">
                {{ mfaConfirmationText }}
              </div>
              <v-tooltip max-width="400" open-on-click :open-on-hover="false">
                <template #activator="{ props: activatorProps }">
                  <v-btn
                    class="checkbox-with-help__help"
                    flat
                    :icon="mdiHelpCircleOutline"
                    aria-label="Hilfe"
                    size="x-small"
                    v-bind="activatorProps"
                  ></v-btn>
                </template>
                <div>
                  Sie können die hinterlegten Flächen mit „Flächen anzeigen“ einsehen und falls
                  nötig manuell ändern.
                </div>
              </v-tooltip>
            </template>
          </v-checkbox>
          <div v-if="isAmaFields" class="mb-6">
            <v-btn variant="outlined" :prepend-icon="mdiEyeOutline" @click="showFieldsMap = true">
              Flächen anzeigen
            </v-btn>
          </div>
          <div class="text-subtitle-2 mb-4">Postanschrift</div>
          <v-row>
            <v-col cols="12">
              <v-text-field
                v-model="address.street"
                label="Straße und Hausnummer"
                density="compact"
                variant="outlined"
                hide-details="auto"
                :rules="ADDRESS_RULES.street"
              ></v-text-field>
            </v-col>
            <v-col cols="auto" class="postal-code">
              <v-text-field
                v-model="address.postalCode"
                label="PLZ"
                density="compact"
                variant="outlined"
                hide-details="auto"
                :rules="ADDRESS_RULES.postalCode"
              ></v-text-field>
            </v-col>
            <v-col>
              <v-text-field
                v-model="address.city"
                label="Ort"
                density="compact"
                variant="outlined"
                hide-details="auto"
                :rules="ADDRESS_RULES.city"
              ></v-text-field>
            </v-col>
          </v-row>
        </v-col>
      </v-row>
    </v-form>
  </v-container>

  <geolocations-dialog
    v-model="showFieldsMap"
    :commodity="props.commodity"
    :hint="isAmaRind ? 'Es werden nur die Flächen des Hauptbetriebs angezeigt.' : undefined"
    editable
    @edit="
      showFieldsMap = false;
      geolocation = true;
    "
  />
</template>

<style scoped>
.postal-code {
  width: 6.5rem;
}
/* Quantity inputs keep a comfortable width instead of growing to fill the
   row, and are allowed to shrink below their intrinsic size so the row never
   wraps, but keep a floor wide enough to show their label. */
.quantity-field {
  flex: 0 1 140px;
  min-width: 110px;
}

/* The select doesn't need to grow with the row; keep it at a comfortable
   reading width so it doesn't consume the entire remaining space on large
   screens, while still able to shrink on narrow ones. */
.select-field {
  flex: 0 1 220px;
  min-width: 150px;
}

/* The yield field is auxiliary; keep it narrow and non-growing. */
.yield-field {
  flex: 0 0 auto;
  width: 60px;
}

/* Statistics keep their natural size; the flexible fields absorb the rest. */
.stats {
  flex: 0 0 auto;
}

/* On very small displays (e.g. iPhone SE, 375px) the combined floors above no
   longer fit, pushing the statistics off the row. Tighten every floor so the
   whole line — statistics included — still fits. */
@media (max-width: 480px) {
  .quantity-field {
    min-width: 56px;
  }

  .select-field {
    min-width: 88px;
  }

  .yield-field {
    width: 56px;
  }
}
</style>
