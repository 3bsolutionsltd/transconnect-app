import jwt, { JwtPayload } from 'jsonwebtoken';
import jwksClient from 'jwks-rsa';

export interface Auth0Identity {
  issuer: string;
  subject: string;
  provider: string;
  email: string | null;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
}

export class Auth0ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Auth0ConfigurationError';
  }
}

export class Auth0TokenValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Auth0TokenValidationError';
  }
}

let cachedJwksUri: string | null = null;
let cachedJwksClient: ReturnType<typeof jwksClient> | null = null;

const normalizeIssuer = (issuer: string) => `${issuer.replace(/\/+$/, '')}/`;

const getAuth0Config = () => {
  const issuer = process.env.AUTH0_ISSUER_URL;
  const audience = process.env.AUTH0_API_AUDIENCE;

  if (!issuer || !audience) {
    throw new Auth0ConfigurationError('Auth0 issuer and API audience must be configured');
  }

  const normalizedIssuer = normalizeIssuer(issuer);
  return {
    issuer: normalizedIssuer,
    audience,
    jwksUri: new URL('.well-known/jwks.json', normalizedIssuer).toString(),
  };
};

const getJwksClient = (jwksUri: string) => {
  if (!cachedJwksClient || cachedJwksUri !== jwksUri) {
    cachedJwksUri = jwksUri;
    cachedJwksClient = jwksClient({
      jwksUri,
      cache: true,
      rateLimit: true,
      jwksRequestsPerMinute: 10,
    });
  }

  return cachedJwksClient;
};

const isJwtPayload = (payload: string | JwtPayload | null | undefined): payload is JwtPayload =>
  Boolean(payload && typeof payload === 'object');

const readNamespacedClaim = (claims: JwtPayload, namespace: string, name: string) => {
  const value = claims[`${namespace}/${name}`];
  return typeof value === 'string' ? value : null;
};

const verifyJwt = (token: string, issuer: string, audience: string, jwksUri: string) => {
  const client = getJwksClient(jwksUri);

  return new Promise<JwtPayload>((resolve, reject) => {
    jwt.verify(
      token,
      (header, callback) => {
        if (!header.kid) {
          callback(new Error('Auth0 access token is missing a key ID'));
          return;
        }

        client.getSigningKey(header.kid, (error, key) => {
          if (error || !key) {
            callback(error || new Error('Auth0 signing key was not found'));
            return;
          }
          callback(null, key.getPublicKey());
        });
      },
      { algorithms: ['RS256'], issuer, audience },
      (error, decoded) => {
        if (error) {
          reject(error);
        } else if (isJwtPayload(decoded)) {
          resolve(decoded);
        } else {
          reject(new Error('Auth0 access token payload is invalid'));
        }
      },
    );
  });
};

export const verifyAuth0AccessToken = async (token: string): Promise<Auth0Identity | null> => {
  if (typeof jwt.decode !== 'function') {
    return null;
  }
  const decodedToken = jwt.decode(token, { complete: true });
  if (
    !decodedToken ||
    decodedToken.header.alg !== 'RS256' ||
    !isJwtPayload(decodedToken.payload) ||
    typeof decodedToken.payload.iss !== 'string'
  ) {
    return null;
  }

  const decoded = decodedToken.payload;
  const configuredIssuer = process.env.AUTH0_ISSUER_URL;
  if (!configuredIssuer) {
    throw new Auth0ConfigurationError('AUTH0_ISSUER_URL must be configured to accept Auth0 access tokens');
  }
  if (decoded.iss !== normalizeIssuer(configuredIssuer)) {
    throw new Auth0TokenValidationError('Auth0 access token issuer does not match AUTH0_ISSUER_URL');
  }

  const config = getAuth0Config();
  let claims: JwtPayload;
  try {
    claims = await verifyJwt(token, config.issuer, config.audience, config.jwksUri);
  } catch {
    throw new Auth0TokenValidationError(
      'Auth0 access token validation failed; check the configured API audience and token authorization.',
    );
  }
  if (typeof claims.sub !== 'string' || !claims.sub) {
    throw new Error('Auth0 access token is missing a subject');
  }

  const namespace = (process.env.AUTH0_CLAIMS_NAMESPACE || 'https://transconnect.app/claims').replace(/\/+$/, '');
  const email = readNamespacedClaim(claims, namespace, 'email');
  const emailVerified = claims[`${namespace}/email_verified`] === true;
  const firstName = readNamespacedClaim(claims, namespace, 'given_name');
  const lastName = readNamespacedClaim(claims, namespace, 'family_name');

  return {
    issuer: config.issuer,
    subject: claims.sub,
    provider: claims.sub.split('|')[0] || 'auth0',
    email: email?.trim().toLowerCase() || null,
    emailVerified,
    firstName,
    lastName,
  };
};
