import { Auth0Client } from '@auth0/nextjs-auth0/server';

const audience = process.env.AUTH0_AUDIENCE
  || (process.env.NODE_ENV === 'development' ? 'https://api.dev.transconnect.app' : undefined);

export const auth0 = new Auth0Client({
  authorizationParameters: audience ? { audience } : undefined,
});
