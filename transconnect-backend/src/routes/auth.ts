import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { body, validationResult } from 'express-validator';
import { EmailService } from '../services/email.service';
import EmailOTPService from '../services/email-otp.service';
import { AuthRequest, authenticateAuth0Token, authenticateToken } from '../middleware/auth';
import { resolvePermissions } from '../services/permissions';
import { sendOtp, sendOtpForIdentifier, verifyOtpCode, verifyOtpCodeForIdentifier } from '../tools/agents/otp.tool';
import MultiProviderSMSService from '../services/multi-provider-sms.service';
import { PhoneNormalizer } from '../utils/phone-normalizer';
import { validateAndNormalizeContact } from '../utils/contact-validation';

const router = Router();

router.get('/session', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).user?.id;
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        verified: true,
      },
    });

    if (!user || !user.verified) {
      return res.status(401).json({ error: 'Invalid or unverified user' });
    }

    return res.json({ user });
  } catch (error) {
    console.error('Session profile lookup error:', error);
    return res.status(500).json({ error: 'Failed to load account session' });
  }
});

router.post('/profile/complete', authenticateAuth0Token, [
  body('firstName').optional({ checkFalsy: true }).isLength({ min: 2 }),
  body('lastName').optional({ checkFalsy: true }).isLength({ min: 2 }),
  body('phone').notEmpty().matches(/^[\+0-9\-\(\)\s]+$/),
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const identity = (req as AuthRequest).auth0Identity;
    if (!identity || !identity.email || !identity.emailVerified) {
      return res.status(403).json({
        error: 'A verified email from Auth0 is required to create your TransConnect profile.',
        code: 'EMAIL_VERIFICATION_REQUIRED',
      });
    }

    const existingIdentity = await prisma.externalIdentity.findUnique({
      where: { issuer_subject: { issuer: identity.issuer, subject: identity.subject } },
      select: { userId: true },
    });
    if (existingIdentity) {
      return res.status(409).json({
        error: 'This Auth0 identity is already linked. Refresh your session and try again.',
        code: 'IDENTITY_ALREADY_LINKED',
      });
    }

    const firstName = String(req.body.firstName || identity.firstName || '').trim();
    const lastName = String(req.body.lastName || identity.lastName || '').trim();
    if (firstName.length < 2 || lastName.length < 2) {
      return res.status(400).json({
        error: 'Enter your first and last name to complete your profile.',
        code: 'NAME_REQUIRED',
      });
    }

    const phoneResult = PhoneNormalizer.normalize(String(req.body.phone), 'UG');
    if (!phoneResult.isValid || !phoneResult.normalizedNumber) {
      return res.status(400).json({
        error: 'Enter a valid phone number, for example +256700123456.',
        code: 'INVALID_PHONE',
        details: phoneResult.issues,
      });
    }

    const [existingEmail, existingPhone] = await Promise.all([
      prisma.user.findFirst({
        where: { email: { equals: identity.email, mode: 'insensitive' } },
        select: { id: true },
      }),
      prisma.user.findUnique({
        where: { phone: phoneResult.normalizedNumber },
        select: { id: true },
      }),
    ]);

    if (existingEmail) {
      return res.status(409).json({
        error: 'An account already uses this email. Sign in with that account or contact support to link it.',
        code: 'ACCOUNT_LINKING_REQUIRED',
      });
    }
    if (existingPhone) {
      return res.status(409).json({
        error: 'This phone number is already associated with a TransConnect account.',
        code: 'PHONE_ALREADY_REGISTERED',
      });
    }

    const password = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
    const user = await prisma.user.create({
      data: {
        email: identity.email,
        password,
        firstName,
        lastName,
        phone: phoneResult.normalizedNumber,
        role: 'PASSENGER',
        verified: true,
        externalIdentities: {
          create: {
            issuer: identity.issuer,
            subject: identity.subject,
            provider: identity.provider,
            emailAtLink: identity.email,
          },
        },
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        verified: true,
      },
    });

    return res.status(201).json({ user });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return res.status(409).json({
        error: 'An account already uses this email, phone number, or Auth0 identity.',
        code: 'PROFILE_CONFLICT',
      });
    }
    console.error('Auth0 profile completion error:', error);
    return res.status(500).json({ error: 'Failed to complete your TransConnect profile' });
  }
});

async function issueEmailVerificationOtp(email: string, firstName?: string) {
  const otpResult = await sendOtpForIdentifier(email, 'email');
  const emailOtpService = EmailOTPService.getInstance();

  const emailResult = await emailOtpService.sendOTP({
    email,
    otp: otpResult.otp,
    agentName: firstName,
    type: 'registration',
  });

  return {
    otpExpiry: otpResult.expiry,
    sent: emailResult.success,
    error: emailResult.error,
  };
}

// Register user
router.post('/register', [
  body('email').isEmail().normalizeEmail(),
  body('password').isLength({ min: 6 }),
  body('firstName').isLength({ min: 2 }),
  body('lastName').isLength({ min: 2 }),
  body('phone').isLength({ min: 10 }).matches(/^[\+0-9\-\(\)\s]+$/),
  body('role').optional().isIn(['PASSENGER', 'ADMIN', 'OPERATOR'])
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, password, firstName, lastName, phone, role } = req.body;

    const contactValidation = validateAndNormalizeContact({ email, phone, defaultCountry: 'UG' });
    if (!contactValidation.isValid) {
      return res.status(400).json({
        error: 'Invalid contact information',
        details: contactValidation.errors,
      });
    }

    const normalizedEmail = contactValidation.normalizedEmail!;
    const normalizedPhone = contactValidation.normalizedPhone!;

    // Check if user exists
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [
          { email: normalizedEmail },
          { phone: normalizedPhone },
        ],
      },
    });
    if (existingUser) {
      return res.status(400).json({ error: 'A user with this email or phone number already exists' });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Validate role (default to PASSENGER if not provided or invalid)
    const validRoles = ['PASSENGER', 'ADMIN', 'OPERATOR'];
    const userRole = validRoles.includes(role) ? role : 'PASSENGER';

    // Create user
    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        password: hashedPassword,
        firstName,
        lastName,
        phone: normalizedPhone,
        role: userRole,
        verified: false
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        verified: true
      }
    });

    const emailVerification = await issueEmailVerificationOtp(normalizedEmail, firstName);

    res.status(201).json({ 
      user, 
      verificationRequired: true,
      verificationChannel: 'email',
      verificationDelivery: {
        emailSent: emailVerification.sent,
        message: emailVerification.sent
          ? 'Verification code sent to your email address'
          : 'Account created, but email delivery failed. Please use resend verification.',
      },
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Verify email OTP and activate account
router.post('/verify-email-otp', [
  body('email').isEmail().normalizeEmail(),
  body('otp').isLength({ min: 6, max: 6 }).withMessage('OTP must be 6 digits'),
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, otp } = req.body;
    const normalizedEmail = String(email).trim().toLowerCase();

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (user.verified) {
      return res.status(200).json({ message: 'Email already verified' });
    }

    const otpValid = await verifyOtpCodeForIdentifier(normalizedEmail, otp, 'email');
    if (!otpValid) {
      return res.status(400).json({ error: 'Invalid or expired verification code' });
    }

    const verifiedUser = await prisma.user.update({
      where: { id: user.id },
      data: { verified: true },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        verified: true,
      },
    });

    const token = jwt.sign(
      { userId: verifiedUser.id, email: verifiedUser.email, role: verifiedUser.role },
      process.env.JWT_SECRET!,
      { expiresIn: '30d' }
    );

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 30);

    return res.status(200).json({
      message: 'Email verified successfully',
      user: verifiedUser,
      token,
      expiresIn: process.env.JWT_EXPIRES_IN || '30d',
      expiresAt: expiresAt.toISOString(),
    });
  } catch (error) {
    console.error('Verify email OTP error:', error);
    return res.status(500).json({ error: 'Failed to verify email' });
  }
});

// Resend verification email OTP
router.post('/resend-email-verification', [
  body('email').isEmail().normalizeEmail(),
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const normalizedEmail = String(req.body.email).trim().toLowerCase();
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (!user) {
      return res.status(200).json({ message: 'If the account exists, a verification code has been sent.' });
    }

    if (user.verified) {
      return res.status(200).json({ message: 'This account is already verified.' });
    }

    const emailVerification = await issueEmailVerificationOtp(normalizedEmail, user.firstName);

    return res.status(200).json({
      message: emailVerification.sent
        ? 'Verification code sent successfully.'
        : 'Unable to deliver verification email right now. Please try again later.',
    });
  } catch (error) {
    console.error('Resend verification OTP error:', error);
    return res.status(500).json({ error: 'Failed to resend verification code' });
  }
});

// Login user
router.post('/login', [
  body('email').isEmail().normalizeEmail(),
  body('password').exists()
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, password } = req.body;

    // Find user
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Check password
    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (!user.verified) {
      return res.status(403).json({
        error: 'Account not verified. Please verify your email before logging in.',
        code: 'EMAIL_VERIFICATION_REQUIRED',
        verificationRequired: true,
      });
    }

    // Generate JWT with 30-day expiry
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET!,
      { expiresIn: '30d' }
    );

    // Calculate expiry timestamp
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 30);

    const userResponse = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      role: user.role,
      permissions: await resolvePermissions({ roleId: (user as any).roleId, legacyRole: user.role }),
    };

    res.json({ 
      user: userResponse, 
      token,
      expiresIn: process.env.JWT_EXPIRES_IN || '30d',
      expiresAt: expiresAt.toISOString()
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Refresh token endpoint - allows users to get a new token before expiry
router.post('/refresh', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];
    
    // Verify token (even if expired, we can still decode it)
    let decoded: any;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET!);
    } catch (error: any) {
      // If token is expired but valid, allow refresh
      if (error.name === 'TokenExpiredError') {
        decoded = jwt.decode(token);
        if (!decoded || !decoded.userId) {
          return res.status(401).json({ 
            error: 'Invalid token',
            code: 'INVALID_TOKEN' 
          });
        }
      } else {
        return res.status(401).json({ 
          error: 'Invalid token',
          code: 'INVALID_TOKEN' 
        });
      }
    }

    // Verify user still exists and is active
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        verified: true
      }
    });

    if (!user || !user.verified) {
      return res.status(401).json({ 
        error: 'User not found or not verified',
        code: 'USER_INVALID'
      });
    }

    // Generate new token
    const newToken = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET!,
      { expiresIn: '30d' }
    );

    // Calculate expiry timestamp
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 30);

    const userResponse = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      role: user.role
    };

    res.json({ 
      user: userResponse, 
      token: newToken,
      expiresIn: process.env.JWT_EXPIRES_IN || '30d',
      expiresAt: expiresAt.toISOString(),
      message: 'Token refreshed successfully'
    });
  } catch (error) {
    console.error('Token refresh error:', error);
    res.status(500).json({ error: 'Token refresh failed' });
  }
});

// Get current user profile
router.get('/me', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        roleId: true,
        verified: true
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({
      ...user,
      permissions: await resolvePermissions({ roleId: user.roleId, legacyRole: user.role }),
    });
  } catch (error) {
    console.error('Get profile error:', error);
    res.status(401).json({ error: 'Invalid token' });
  }
});

// Update current user profile
router.put('/profile', [
  body('firstName').optional().isLength({ min: 2 }),
  body('lastName').optional().isLength({ min: 2 }),
  body('phone').optional().isLength({ min: 10 }).matches(/^[\+]?[0-9\-\(\)\s]+$/)
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const authHeader = req.headers.authorization;
    if (!authHeader) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;

    const { firstName, lastName, phone } = req.body;

    let normalizedPhone: string | undefined;
    if (typeof phone === 'string') {
      const contactValidation = validateAndNormalizeContact({ phone, defaultCountry: 'UG' });
      if (!contactValidation.isValid) {
        return res.status(400).json({
          error: 'Invalid contact information',
          details: contactValidation.errors,
        });
      }
      normalizedPhone = contactValidation.normalizedPhone;
    }

    const updatedUser = await prisma.user.update({
      where: { id: decoded.userId },
      data: {
        ...(firstName && { firstName }),
        ...(lastName && { lastName }),
        ...(normalizedPhone && { phone: normalizedPhone })
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        verified: true
      }
    });

    res.json(updatedUser);
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// Forgot password - Send reset email
router.post('/forgot-password', [
  body('email').isEmail().normalizeEmail()
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email } = req.body;

    // Check if user exists
    const user = await prisma.user.findUnique({ where: { email } });
    
    // For security, always return success even if user doesn't exist
    // This prevents email enumeration attacks
    if (!user) {
      return res.json({ 
        message: 'If the email exists, password reset instructions have been sent.' 
      });
    }

    // Generate reset token (valid for 1 hour)
    const resetToken = jwt.sign(
      { userId: user.id, email: user.email, type: 'password-reset' },
      process.env.JWT_SECRET!,
      { expiresIn: '1h' }
    );

    // Create reset link
    const resetLink = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/reset-password?token=${resetToken}`;
    
    console.log('Password reset requested for:', email);
    console.log('Reset link:', resetLink);

    // Send password reset email
    const emailService = EmailService.getInstance();
    await emailService.sendPasswordResetEmail(user.email, {
      userName: `${user.firstName} ${user.lastName}`,
      resetLink,
      resetToken,
      expiresIn: '1 hour'
    });

    res.json({ 
      message: 'Password reset instructions have been sent to your email.'
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'Failed to process password reset request' });
  }
});

// Reset password with token
router.post('/reset-password', [
  body('token').exists(),
  body('password').isLength({ min: 6 })
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { token, password } = req.body;

    // Verify reset token
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    
    if (decoded.type !== 'password-reset') {
      return res.status(400).json({ error: 'Invalid reset token' });
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Update user password
    await prisma.user.update({
      where: { id: decoded.userId },
      data: { password: hashedPassword }
    });

    res.json({ message: 'Password has been reset successfully' });
  } catch (error) {
    console.error('Reset password error:', error);
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(400).json({ error: 'Invalid or expired reset token' });
    }
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

// Delete user account
router.delete('/delete-account', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id;

    // Check if user exists
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        bookings: true,
        payments: true
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Delete associated data (cascade delete should handle most, but let's be explicit)
    // Delete payments first (they reference bookings)
    await prisma.payment.deleteMany({
      where: { userId: userId }
    });

    // Delete bookings
    await prisma.booking.deleteMany({
      where: { userId: userId }
    });

    // Delete notifications
    await prisma.notification.deleteMany({
      where: { userId: userId }
    });

    // Finally, delete the user account
    await prisma.user.delete({
      where: { id: userId }
    });

    res.json({ 
      message: 'Account deleted successfully',
      deletedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Delete account error:', error);
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

// Phone OTP Login/Registration - Request OTP
router.post('/request-otp', [
  body('phoneNumber').notEmpty().withMessage('Phone number is required')
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { phoneNumber } = req.body;
    const requestedChannel = req.body.deliveryChannel === 'whatsapp' ? 'whatsapp' : 'sms';

    // Normalize phone number
    const phoneValidation = PhoneNormalizer.normalize(phoneNumber, 'UG');
    
    if (!phoneValidation.isValid) {
      return res.status(400).json({ 
        error: 'Invalid phone number format',
        details: phoneValidation.issues,
        expected: 'Use formats like: +256700123456, 0700123456, or 700123456'
      });
    }

    const normalizedPhone = phoneValidation.normalizedNumber!;
    console.log(`📱 OTP request for: "${phoneNumber}" → "${normalizedPhone}"`);

    const existingUser = await prisma.user.findFirst({
      where: { phone: normalizedPhone },
      select: {
        email: true,
        firstName: true,
      },
    });

    // Generate OTP
    const otpResult = await sendOtp(normalizedPhone);
    
    // Send OTP through the requested channel, then the alternate channel.
    const smsService = MultiProviderSMSService.getInstance();
    const smsResult = await smsService.sendOTPWithFallback(normalizedPhone, otpResult.otp, 'login', requestedChannel);
    
    console.log(`📱 SMS Result: ${smsResult.success ? '✅' : '❌'} via ${smsResult.provider}`);
    if (smsResult.cost) console.log(`💰 Estimated cost: ${smsResult.cost}`);
    if (smsResult.fallbackUsed) console.log('🔄 Fallback provider was used');

    let emailBackupSent = false;
    if (!smsResult.success && existingUser?.email) {
      console.log('📧 SMS failed for passenger login, sending email backup...');
      const emailOtpService = EmailOTPService.getInstance();
      const emailResult = await emailOtpService.sendOTP({
        email: existingUser.email,
        otp: otpResult.otp,
        agentName: existingUser.firstName,
        type: 'login',
      });

      if (emailResult.success) {
        console.log('✅ Passenger email OTP sent as backup');
        emailBackupSent = true;
      } else {
        console.log('❌ Passenger SMS and email backup both failed:', emailResult.error);
      }
    }
    
    if (!smsResult.success && !emailBackupSent) {
      return res.status(500).json({
        error: 'Failed to send OTP',
        details: smsResult.error,
        message: 'Unable to send OTP by SMS or WhatsApp. Please try again later.'
      });
    }

    res.status(200).json({ 
      message: smsResult.success
        ? `OTP sent via ${smsResult.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}`
        : 'SMS and WhatsApp delivery failed. OTP sent to your email instead.',
      phoneNumber: normalizedPhone,
      next_step: 'verify_otp',
      delivery: {
        sms: smsResult.success && smsResult.channel === 'sms',
        whatsapp: smsResult.success && smsResult.channel === 'whatsapp',
        email: emailBackupSent,
        provider: smsResult.provider,
        channel: smsResult.channel,
        instruction: smsResult.success
          ? `Please enter the 6-digit code sent to your ${smsResult.channel === 'whatsapp' ? 'WhatsApp' : 'phone'}`
          : 'SMS delivery failed. Please check your email for the 6-digit code.'
      }
    });
  } catch (error: any) {
    console.error('Request OTP error:', error);
    res.status(500).json({ error: 'Failed to send OTP' });
  }
});

// Phone OTP Login/Registration - Verify OTP
router.post('/verify-otp', [
  body('phoneNumber').notEmpty().withMessage('Phone number is required'),
  body('otp').isLength({ min: 6, max: 6 }).withMessage('OTP must be 6 digits')
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { phoneNumber, otp } = req.body;

    // Normalize phone number
    const phoneValidation = PhoneNormalizer.normalize(phoneNumber, 'UG');
    const normalizedPhone = phoneValidation.isValid ? phoneValidation.normalizedNumber! : phoneNumber;
    
    console.log(`📱 OTP verification for: "${phoneNumber}" → "${normalizedPhone}"`);

    // Verify OTP
    const ok = await verifyOtpCode(normalizedPhone, otp);
    if (!ok) {
      return res.status(400).json({ error: 'Invalid or expired OTP' });
    }

    // Check if user exists
    let user = await prisma.user.findFirst({
      where: { phone: normalizedPhone }
    });

    let isNewUser = false;

    // If user doesn't exist, create a new PASSENGER account
    if (!user) {
      isNewUser = true;
      console.log(`🆕 Creating new user account for ${normalizedPhone}`);
      
      // Generate default names from phone number
      const phoneDigits = normalizedPhone.replace(/\D/g, '').slice(-4);
      const firstName = 'Passenger';
      const lastName = phoneDigits;
      
      // Hash a temporary password (user can set it later if needed)
      const tempPassword = await bcrypt.hash(Math.random().toString(36).slice(-12), 12);

      user = await prisma.user.create({
        data: {
          email: `${normalizedPhone.replace(/\D/g, '')}@transconnect.app`, // Temporary email
          password: tempPassword,
          firstName,
          lastName,
          phone: normalizedPhone,
          role: 'PASSENGER',
          verified: true,
          phoneVerifiedAt: new Date(),
        }
      });

      console.log(`✅ New passenger account created: ${user.id}`);
    } else if (!user.phoneVerifiedAt) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { phoneVerifiedAt: new Date() },
      });
    } else {
      console.log(`✅ Existing user logged in: ${user.id}`);
    }

    if (!user) {
      return res.status(500).json({ error: 'Failed to resolve user account' });
    }

    // Generate JWT token with 30-day expiry
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET!,
      { expiresIn: '30d' }
    );

    // Calculate expiry timestamp
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 30);

    const userResponse = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      role: user.role
    };

    res.status(isNewUser ? 201 : 200).json({ 
      user: userResponse, 
      token,
      expiresIn: '30d',
      expiresAt: expiresAt.toISOString(),
      isNewUser,
      message: isNewUser 
        ? 'Account created and logged in successfully' 
        : 'Logged in successfully'
    });
  } catch (error: any) {
    console.error('Verify OTP error:', error);
    res.status(500).json({ error: 'Failed to verify OTP' });
  }
});

export default router;