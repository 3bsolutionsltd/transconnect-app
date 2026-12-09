import crypto from 'crypto';
import { sendOtpForIdentifier } from '../tools/agents/otp.tool';

describe('OTP generation', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalDemoMode = process.env.DEMO_MODE;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    process.env.DEMO_MODE = 'true';
    jest.spyOn(crypto, 'randomInt');
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = originalDemoMode;
  });

  it('uses a random code and never logs the code or phone number in production', async () => {
    const phoneNumber = '+256700123456';
    const { otp } = await sendOtpForIdentifier(phoneNumber, 'phone');
    const logs = logSpy.mock.calls.flat().join(' ');

    expect(otp).toMatch(/^\d{6}$/);
    expect(crypto.randomInt).toHaveBeenCalledWith(100000, 1000000);
    expect(logs).not.toContain(otp);
    expect(logs).not.toContain(phoneNumber);
    expect(logs).not.toContain('Fixed OTP');
  });
});
