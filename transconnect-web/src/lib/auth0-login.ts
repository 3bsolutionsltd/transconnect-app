export function getGoogleLoginUrl(signUp = false): string {
  const parameters = new URLSearchParams({
    connection: 'google-oauth2',
    prompt: 'select_account',
    returnTo: '/search',
  });

  if (signUp) {
    parameters.set('screen_hint', 'signup');
  }

  return `/auth/login?${parameters.toString()}`;
}
