<script setup>
defineProps({
  icon: { type: String, required: true },
  label: { type: String, required: true },
  /** Show only the icon, with the label for screen readers and as tooltip */
  compact: Boolean,
});
</script>

<template>
  <v-chip
    color="primary"
    variant="flat"
    size="small"
    :prepend-icon="compact ? undefined : icon"
    :title="compact ? label : undefined"
  >
    <template v-if="compact">
      <v-icon :icon="icon" />
      <span class="d-sr-only">{{ label }}</span>
    </template>
    <template v-else>{{ label }}</template>
  </v-chip>
</template>
