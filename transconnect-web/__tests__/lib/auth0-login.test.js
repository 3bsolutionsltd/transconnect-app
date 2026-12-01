const { getGoogleLoginUrl } = require('../../src/lib/auth0-login');

describe('getGoogleLoginUrl', () => {
  it('requests Google account selection for sign-in', () => {
    const url = new URL(getGoogleLoginUrl(), 'http://localhost');

    expect(url.pathname).toBe('/auth/login');
    expect(url.searchParams.get('connection')).toBe('google-oauth2');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('returnTo')).toBe('/search');
    expect(url.searchParams.has('screen_hint')).toBe(false);
  });

  it('preserves the sign-up hint while requesting account selection', () => {
    const url = new URL(getGoogleLoginUrl(true), 'http://localhost');

    expect(url.searchParams.get('connection')).toBe('google-oauth2');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('screen_hint')).toBe('signup');
  });
});
