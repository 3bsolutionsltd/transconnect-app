import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import BookingForm from '../../src/components/booking/BookingForm';
import { useAuth } from '../../src/contexts/AuthContext';

type MockStopSelectorProps = {
  onStopsSelected: (
    boardingStop: string,
    alightingStop: string,
    price: number,
    status: 'idle' | 'loading' | 'ready' | 'error'
  ) => void;
};

jest.mock('../../src/components/booking/StopSelector', () => ({
  __esModule: true,
  default: ({ onStopsSelected }: MockStopSelectorProps) => (
    <div>
      <button
        type="button"
        onClick={() => onStopsSelected('Kampala', 'Mbale', 0, 'loading')}
      >
        Start fare calculation
      </button>
      <button
        type="button"
        onClick={() => onStopsSelected('Kampala', 'Mbale', 30000, 'ready')}
      >
        Complete fare calculation
      </button>
    </div>
  ),
}));

jest.mock('../../src/contexts/AuthContext', () => ({
  useAuth: jest.fn(),
}));

jest.mock('../../src/lib/notificationService', () => ({
  useNotificationService: () => ({ onBookingCreated: jest.fn() }),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: React.PropsWithChildren<{ href: string }>) => (
    <a href={href}>{children}</a>
  ),
}));

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

const mockUseAuth = useAuth as jest.Mock;

describe('BookingForm fare display', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({
      user: {
        firstName: 'Test',
        lastName: 'Passenger',
        phone: '0700000000',
        email: 'passenger@example.com',
      },
      isAuthenticated: true,
    });
  });

  it('does not show a zero fare while calculating and shows the class fare when ready', () => {
    render(
      <BookingForm
        routeId="route-1"
        price={30000}
        selectedSeats={['4']}
        defaultTravelDate="2026-12-31"
        serviceClasses={[
          {
            id: 'standard',
            name: 'Standard',
            fullRouteFare: 45000,
            seatNumbers: ['4'],
          },
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Start fare calculation' }));

    expect(screen.getByRole('button', {
      name: 'Review Booking Details - Calculating fare...',
    })).toBeDisabled();
    expect(screen.getAllByText('Calculating fare...').length).toBeGreaterThan(0);
    expect(screen.queryByText('UGX 0')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Complete fare calculation' }));

    expect(screen.getByRole('button', {
      name: 'Review Booking Details - UGX 45,000',
    })).toBeEnabled();
    expect(screen.getAllByText('UGX 45,000').length).toBeGreaterThan(0);
  });
});
