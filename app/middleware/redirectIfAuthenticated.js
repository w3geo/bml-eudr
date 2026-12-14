export default defineNuxtRouteMiddleware((to) => {
  const isAuthenticated = useUserSession().loggedIn.value;
  const redirect = useCookie('redirect');

  if (isAuthenticated) {
    const destination = redirect.value;
    if (destination) {
      redirect.value = undefined;
      return navigateTo(destination);
    }
  } else if (to.query.nr) {
    // Restore the filter after login
    redirect.value = to.fullPath;
  }
});
