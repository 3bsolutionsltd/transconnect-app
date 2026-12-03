import React from 'react';
import { render, screen } from '@testing-library/react';
import Header from '../../src/components/Header';
import { useAuth } from '../../src/contexts/AuthContext';

jest.mock('../../src/contexts/AuthContext', () => ({
  useAuth: jest.fn(),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

jest.mock('../../src/components/branding/TransConnectLogo', () => () => null);

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;

const mockAuthState = (loading: boolean) => {
  mockUseAuth.mockReturnValue({
    user: null,
    loading,
    isAuthenticated: false,
    profileSetupRequired: false,
    profileIdentity: null,
    login: jest.fn(),
    register: jest.fn(),
    completeProfile: jest.fn(),
    logout: jest.fn(),
  });
};

describe('Header authentication loading state', () => {
  it('hides sign-in and sign-up actions while the Auth0 session is resolving', () => {
    mockAuthState(true);

    render(<Header />);

    expect(screen.queryByText('Sign In')).not.toBeInTheDocument();
    expect(screen.queryByText('Sign Up')).not.toBeInTheDocument();
  });

  it('shows sign-in and sign-up actions after resolving as unauthenticated', () => {
    mockAuthState(false);

    render(<Header />);

    expect(screen.getByText('Sign In')).toBeInTheDocument();
    expect(screen.getByText('Sign Up')).toBeInTheDocument();
  });
});
