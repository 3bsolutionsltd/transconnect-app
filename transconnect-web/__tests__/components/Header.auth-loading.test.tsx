import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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

const mockAuthState = (loading: boolean, accountLinkingRequired = false, logout = jest.fn()) => {
  mockUseAuth.mockReturnValue({
    user: null,
    loading,
    isAuthenticated: false,
    accountLinkingRequired,
    profileSetupRequired: false,
    profileIdentity: null,
    login: jest.fn(),
    register: jest.fn(),
    completeProfile: jest.fn(),
    logout,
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

  it('shows an account-linking banner outside the navigation with clear next steps', () => {
    mockAuthState(false, true);

    render(<Header />);

    const banner = screen.getByRole('region', {
      name: 'Google sign-in succeeded, but you are not signed in to TransConnect',
    });

    expect(banner).toBeInTheDocument();
    expect(banner.closest('header')).toBeNull();
    expect(screen.getByText(/this Google identity is not linked to it/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with existing account' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Contact support' })).toHaveAttribute('href', '/contact');
    expect(screen.queryByText('Sign In')).not.toBeInTheDocument();
    expect(screen.queryByText('Sign Up')).not.toBeInTheDocument();
  });

  it('allows the user to end the Google session from the linking notice', () => {
    const logout = jest.fn();
    mockAuthState(false, true, logout);

    render(<Header />);

    fireEvent.click(screen.getByRole('button', { name: 'Sign out of Google' }));

    expect(logout).toHaveBeenCalled();
  });
});
