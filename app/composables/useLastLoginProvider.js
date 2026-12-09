const STORAGE_KEY = 'lastLoginProvider';

/**
 * Saves the login provider of the current session, and gives the one saved last. Used in app.vue,
 * so every login is saved: they all end with a full page load, but not always on /account.
 * @returns {import('vue').Ref<import('~~/shared/utils/constants').LoginProvider|undefined>}
 */
export function useLastLoginProvider() {
  const { session } = useUserSession();
  /** @type {import('vue').Ref<import('~~/shared/utils/constants').LoginProvider|undefined>} */
  const lastLoginProvider = ref();
  onMounted(() => {
    try {
      if (session.value?.loginProvider) {
        localStorage.setItem(STORAGE_KEY, session.value.loginProvider);
      }
      lastLoginProvider.value = /** @type {any} */ (localStorage.getItem(STORAGE_KEY) ?? undefined);
    } catch {
      // localStorage is not available, e.g. blocked by the browser
    }
  });
  return lastLoginProvider;
}
