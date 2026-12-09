import crypto from 'crypto';

// In-memory OTP store for demo purposes
// In production, use Redis or database
const otpStore = new Map<string, { otp: string; expiry: number }>();

type OtpChannel = 'phone' | 'email';

function makeOtpKey(identifier: string, channel: OtpChannel = 'phone'): string {
  const normalizedIdentifier = channel === 'email'
    ? identifier.trim().toLowerCase()
    : identifier.trim();
  return `${channel}:${normalizedIdentifier}`;
}

export async function sendOtpForIdentifier(identifier: string, channel: OtpChannel = 'phone'): Promise<{ otp: string; expiry: number }> {
  const key = makeOtpKey(identifier, channel);

  // In demo mode, use a fixed OTP for easier testing
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isDemoMode = nodeEnv !== 'production' &&
    (process.env.DEMO_MODE === 'true' || nodeEnv === 'development' || nodeEnv === 'test');
  const otp = isDemoMode ? '123456' : generateSecureOtp();
  const expiry = Date.now() + (parseInt(process.env.OTP_EXPIRY || '600') * 1000); // 10 minutes default

  otpStore.set(key, { otp, expiry });

  // Log for development/debugging
  if (isDemoMode) {
    console.log(`🧪 [DEMO MODE] OTP generated for ${channel} (expires in ${process.env.OTP_EXPIRY || '600'} seconds)`);
  } else {
    console.log(`OTP generated for ${channel} (expires in ${process.env.OTP_EXPIRY || '600'} seconds)`);
  }

  return { otp, expiry };
}

export async function verifyOtpCodeForIdentifier(identifier: string, otp: string, channel: OtpChannel = 'phone'): Promise<boolean> {
  const key = makeOtpKey(identifier, channel);
  const stored = otpStore.get(key);
  if (!stored) return false;

  if (Date.now() > stored.expiry) {
    otpStore.delete(key);
    return false;
  }

  if (stored.otp === otp) {
    otpStore.delete(key);
    return true;
  }

  return false;
}

export async function sendOtp(phone: string): Promise<{ otp: string; expiry: number }> {
  return sendOtpForIdentifier(phone, 'phone');
}

export async function verifyOtpCode(phone: string, otp: string): Promise<boolean> {
  return verifyOtpCodeForIdentifier(phone, otp, 'phone');
}

export function generateSecureOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}