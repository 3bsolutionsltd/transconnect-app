import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { resolvePermissions } from '../services/permissions';
import {
  Auth0ConfigurationError,
  Auth0Identity,
  Auth0TokenValidationError,
  verifyAuth0AccessToken,
} from '../services/auth0-token.service';

export interface AuthRequest extends Request {
  auth0Identity?: Auth0Identity;
  user?: {
    id: string;
    email: string;
    role: string;
    roles?: string[];
    roleId?: string | null;
    permissions?: string[];
  };
}

const userSelect = {
  id: true,
  email: true,
  role: true,
  roleId: true,
  verified: true,
  operatorUser: {
    select: {
      id: true,
      active: true,
    },
  },
  fieldOperatorScopes: {
    where: { active: true },
    select: { id: true },
  },
} as const;

type AuthenticatedDbUser = Prisma.UserGetPayload<{ select: typeof userSelect }>;

const setAuthenticatedUser = async (req: AuthRequest, user: AuthenticatedDbUser) => {
  const roles = new Set<string>([user.role]);

  if (user.operatorUser?.active) {
    roles.add('OPERATOR');
  }
  if (user.fieldOperatorScopes?.length > 0) {
    roles.add('OPERATOR_FIELD_OPERATOR');
  }

  req.user = {
    id: user.id,
    email: user.email,
    role: user.role,
    roles: Array.from(roles),
    roleId: user.roleId ?? null,
    permissions: await resolvePermissions({
      roleId: user.roleId,
      legacyRole: user.role,
    }),
  };
};

const resolveAuth0User = async (identity: Auth0Identity) => {
  const existingIdentity = await prisma.externalIdentity.findUnique({
    where: { issuer_subject: { issuer: identity.issuer, subject: identity.subject } },
    select: { user: { select: userSelect } },
  });
  const linkedUser = existingIdentity?.user;
  if (linkedUser) {
    return { user: linkedUser };
  }
  if (existingIdentity) {
    throw new Error('Auth0 identity is linked to a missing TransConnect user');
  }

  if (!identity.email || !identity.emailVerified) {
    return {
      error: 'Verify your email address with your identity provider before continuing.',
      code: 'EMAIL_VERIFICATION_REQUIRED',
      status: 403,
    };
  }

  const matchedUser = await prisma.user.findFirst({
    where: { email: { equals: identity.email, mode: 'insensitive' } },
    select: userSelect,
  });

  if (!matchedUser) {
    return {
      error: 'Complete your TransConnect profile to continue.',
      code: 'PROFILE_SETUP_REQUIRED',
      status: 409,
      identity: {
        email: identity.email,
        firstName: identity.firstName,
        lastName: identity.lastName,
      },
    };
  }

  if (!matchedUser.verified || matchedUser.role !== 'PASSENGER') {
    return {
      error: 'This account needs explicit identity linking. Sign in with its existing method or contact support.',
      code: 'ACCOUNT_LINKING_REQUIRED',
      status: 403,
    };
  }

  try {
    await prisma.externalIdentity.create({
      data: {
        userId: matchedUser.id,
        issuer: identity.issuer,
        subject: identity.subject,
        provider: identity.provider,
        emailAtLink: identity.email,
      },
    });
    return { user: matchedUser };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
      throw error;
    }

    const concurrentlyLinkedIdentity = await prisma.externalIdentity.findUnique({
      where: { issuer_subject: { issuer: identity.issuer, subject: identity.subject } },
      select: { user: { select: userSelect } },
    });
    const concurrentlyLinkedUser = concurrentlyLinkedIdentity?.user;
    if (!concurrentlyLinkedUser) {
      throw error;
    }
    return { user: concurrentlyLinkedUser };
  }
};

export const authenticateAuth0Token = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) {
      return res.status(401).json({ error: 'Auth0 access token required', code: 'AUTH0_TOKEN_REQUIRED' });
    }

    const identity = await verifyAuth0AccessToken(token);
    if (!identity) {
      return res.status(401).json({ error: 'A valid Auth0 access token is required', code: 'INVALID_AUTH0_TOKEN' });
    }
    req.auth0Identity = identity;
    return next();
  } catch (error) {
    if (error instanceof Auth0ConfigurationError) {
      return res.status(503).json({ error: error.message, code: 'AUTH0_NOT_CONFIGURED' });
    }
    if (error instanceof Auth0TokenValidationError) {
      return res.status(401).json({ error: error.message, code: 'INVALID_AUTH0_TOKEN' });
    }
    console.error('Auth0 token validation error:', error);
    return res.status(401).json({ error: 'Invalid or expired Auth0 access token', code: 'INVALID_AUTH0_TOKEN' });
  }
};

export const authenticateToken = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      return res.status(401).json({ error: 'Access token required' });
    }

    const auth0Identity = await verifyAuth0AccessToken(token);
    if (auth0Identity) {
      const resolution = await resolveAuth0User(auth0Identity);
      if ('user' in resolution && resolution.user) {
        await setAuthenticatedUser(req, resolution.user);
        return next();
      }
      if ('user' in resolution) {
        throw new Error('Auth0 identity did not resolve to a TransConnect user');
      }
      return res.status(resolution.status).json({
        error: resolution.error,
        code: resolution.code,
        ...('identity' in resolution ? { identity: resolution.identity } : {}),
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    
    // Verify user still exists and is verified
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: userSelect,
    });

    if (!user || !user.verified) {
      return res.status(401).json({ error: 'Invalid or unverified user' });
    }

    await setAuthenticatedUser(req, user);
    next();
  } catch (error: any) {
    if (error instanceof Auth0ConfigurationError) {
      return res.status(503).json({ error: error.message, code: 'AUTH0_NOT_CONFIGURED' });
    }
    if (error instanceof Auth0TokenValidationError) {
      return res.status(401).json({ error: error.message, code: 'INVALID_AUTH0_TOKEN' });
    }
    console.error('Auth middleware error:', error);
    
    // Provide specific error messages for different JWT errors
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ 
        error: 'Invalid token signature', 
        code: 'INVALID_TOKEN',
        message: 'Please log in again' 
      });
    } else if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        error: 'Token expired', 
        code: 'TOKEN_EXPIRED',
        message: 'Please log in again' 
      });
    } else {
      return res.status(403).json({ 
        error: 'Invalid or expired token',
        code: 'AUTH_ERROR'
      });
    }
  }
};

export const requireRole = (roles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const userRoles = req.user.roles ?? [req.user.role];
    const hasRequiredRole = roles.some(role => userRoles.includes(role));

    if (!hasRequiredRole) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    next();
  };
};

/** Passes when the user holds any one of the listed permission slugs. */
export const requirePermission = (...permissions: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const granted = req.user.permissions ?? [];
    if (!permissions.some(permission => granted.includes(permission))) {
      return res.status(403).json({
        error: 'Insufficient permissions',
        code: 'PERMISSION_DENIED',
        required: permissions,
      });
    }

    next();
  };
};

export const PLATFORM_OPERATIONS_ROLES = [
  'ADMIN',
  'MANAGER',
  'MASTER_FIELD_OPERATOR',
  'OPERATOR_FIELD_OPERATOR',
] as const;

export const canAccessAllOperationsBookings = (role?: string) => {
  return role === 'ADMIN' || role === 'MANAGER' || role === 'MASTER_FIELD_OPERATOR';
};

export const getScopedOperatorIdsForUser = async (userId: string, role?: string) => {
  if (canAccessAllOperationsBookings(role)) {
    return null;
  }

  if (role !== 'OPERATOR_FIELD_OPERATOR') {
    return [];
  }

  const scopes = await prisma.fieldOperatorScope.findMany({
    where: {
      userId,
      active: true,
    },
    select: {
      operatorId: true,
    },
  });

  return scopes.map(scope => scope.operatorId);
};

// Admin-only middleware
export const isAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  if (req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Admin access required' });
  }

  next();
};