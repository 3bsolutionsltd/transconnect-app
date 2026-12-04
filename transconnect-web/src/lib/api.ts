import axios from 'axios';

// Dynamic API URL configuration
const getBackendPort = () => {
  return process.env.NEXT_PUBLIC_BACKEND_PORT || '5000';
};

const getApiBaseUrl = () => {
  // Always use the environment variable if available, otherwise construct the URL
  return process.env.NEXT_PUBLIC_API_URL || `http://localhost:${getBackendPort()}/api`;
};

const API_URL = getApiBaseUrl();
let auth0AccessToken: string | null = null;
let auth0AccessTokenExpiresAt = 0;

export const clearAuth0AccessToken = () => {
  auth0AccessToken = null;
  auth0AccessTokenExpiresAt = 0;
};

export const loadAuth0AccessToken = async () => {
  const response = await fetch('/auth/access-token', {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (response.status === 401) {
    clearAuth0AccessToken();
    return null;
  }
  if (!response.ok) {
    throw new Error('Unable to retrieve the Auth0 API access token');
  }

  const result = await response.json();
  if (typeof result.token !== 'string' || !result.token) {
    throw new Error('Auth0 did not return an API access token. Check the configured API audience.');
  }

  auth0AccessToken = result.token;
  auth0AccessTokenExpiresAt = typeof result.expires_at === 'number'
    ? result.expires_at * 1000
    : Date.now() + 5 * 60 * 1000;
  return auth0AccessToken;
};

export const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Add auth token to requests if available
api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const token = auth0AccessToken && auth0AccessTokenExpiresAt > Date.now() + 30_000
      ? auth0AccessToken
      : localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

// Handle auth errors globally
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 || error.response?.status === 403) {
      if (typeof window !== 'undefined') {
        const legacyToken = localStorage.getItem('token');
        const requestAuthorization = error.config?.headers?.Authorization
          ?? error.config?.headers?.get?.('Authorization');
        if (legacyToken && requestAuthorization === `Bearer ${legacyToken}`) {
          localStorage.removeItem('token');
          localStorage.removeItem('user');
        }
      }
    }
    return Promise.reject(error);
  }
);

// Auth API functions
export const authApi = {
  async getSession() {
    const response = await api.get('/auth/session');
    return response.data;
  },

  async login(email: string, password: string) {
    const response = await api.post('/auth/login', { email, password });
    if (response.data.token && typeof window !== 'undefined') {
      localStorage.setItem('token', response.data.token);
      localStorage.setItem('user', JSON.stringify(response.data.user));
    }
    return response.data;
  },

  async register(userData: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    password: string;
    role?: string;
  }) {
    const response = await api.post('/auth/register', userData);
    if (response.data.token && typeof window !== 'undefined') {
      localStorage.setItem('token', response.data.token);
      localStorage.setItem('user', JSON.stringify(response.data.user));
    }
    return response.data;
  },

  async verifyEmailOtp(payload: { email: string; otp: string }) {
    const response = await api.post('/auth/verify-email-otp', payload);
    if (response.data.token && typeof window !== 'undefined') {
      localStorage.setItem('token', response.data.token);
      localStorage.setItem('user', JSON.stringify(response.data.user));
    }
    return response.data;
  },

  async resendEmailVerification(email: string) {
    const response = await api.post('/auth/resend-email-verification', { email });
    return response.data;
  },

  async requestPhoneOtp(phoneNumber: string, deliveryChannel: 'sms' | 'whatsapp' = 'sms') {
    const response = await api.post('/auth/request-otp', { phoneNumber, deliveryChannel });
    return response.data;
  },

  async verifyPhoneOtp(phoneNumber: string, otp: string) {
    const response = await api.post('/auth/verify-otp', { phoneNumber, otp });
    if (response.data.token && typeof window !== 'undefined') {
      localStorage.setItem('token', response.data.token);
      localStorage.setItem('user', JSON.stringify(response.data.user));
    }
    return response.data;
  },

  async completeAuth0Profile(profile: { firstName: string; lastName: string; phone: string }) {
    const response = await api.post('/auth/profile/complete', profile);
    return response.data;
  },

  logout() {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
    }
    clearAuth0AccessToken();
  },

  getCurrentUser() {
    if (typeof window !== 'undefined') {
      const userStr = localStorage.getItem('user');
      return userStr ? JSON.parse(userStr) : null;
    }
    return null;
  },

  getToken() {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('token');
    }
    return null;
  },

  isAuthenticated() {
    if (typeof window !== 'undefined') {
      return !!localStorage.getItem('token');
    }
    return false;
  }
};

export async function fetchRoutes(params?: Record<string, any>) {
  console.log('Fetching routes with params:', params);
  console.log('API Base URL:', api.defaults.baseURL);
  try {
    const res = await api.get('/routes', { params });
    // Handle both array response and object response with routes property
    const routes = Array.isArray(res.data) ? res.data : res.data?.routes || [];
    console.log('Routes API response:', routes.length || 0, 'routes found');
    return routes;
  } catch (error) {
    console.error('Error fetching routes:', error);
    throw error;
  }
}

export async function fetchRouteById(id: string, params?: Record<string, any>) {
  const res = await api.get(`/routes/${id}`, { params });
  return res.data;
}

export async function createBooking(token: string | null, payload: any) {
  const headers: any = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await api.post('/bookings', payload, { headers });
  return res.data;
}

export async function createReturnBookingOrder(payload: {
  outbound: Record<string, unknown>;
  return: Record<string, unknown>;
}) {
  const res = await api.post('/bookings/round-trip', payload);
  return res.data;
}

export async function getMyBookings(token: string | null, bookingIds?: string[]) {
  const headers: any = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await api.get('/bookings/my-bookings', {
    headers,
    ...(bookingIds ? { params: { ids: bookingIds.join(',') } } : {}),
  });
  return res.data;
}

export async function cancelBooking(bookingId: string, token: string | null) {
  const headers: any = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await api.put(`/bookings/${bookingId}/cancel`, {}, { headers });
  return res.data;
}

export async function modifyBookingDate(bookingId: string, newDate: string, token: string | null) {
  const headers: any = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await api.patch(`/bookings/${bookingId}/modify-date`, { travelDate: newDate }, { headers });
  return res.data;
}

export async function getBookingStatus(bookingId: string, token: string | null) {
  const headers: any = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await api.get(`/bookings/${bookingId}/status`, { headers });
  return res.data;
}

// Payment API functions
export const paymentApi = {
  async status(paymentId: string) {
    const response = await api.get(`/payments/${encodeURIComponent(paymentId)}/status`);
    return response.data;
  },

  async initiate(paymentData: {
    bookingId?: string;
    bookingIds?: string[];
    bookingOrderId?: string;
    method: string;
    phoneNumber?: string;
    totalAmount?: number;
    returnTo?: string;
  }) {
    const response = await api.post('/payments/initiate', paymentData);
    return response.data;
  },

  async quote(paymentData: {
    bookingId?: string;
    bookingIds?: string[];
    bookingOrderId?: string;
    method: string;
    totalAmount?: number;
  }) {
    const response = await api.post('/payments/quote', paymentData);
    return response.data;
  },

  async getStatus(paymentId: string) {
    const response = await api.get(`/payments/${paymentId}/status`);
    return response.data;
  },

  async getHistory(page = 1, limit = 10) {
    const response = await api.get('/payments/history', { params: { page, limit } });
    return response.data;
  },

  async getSupportedMethods() {
    const response = await api.get('/payments/methods');
    return response.data;
  },

  async validatePaymentMethod(method: string, phoneNumber: string) {
    const response = await api.post('/payments/validate', { method, phoneNumber });
    return response.data;
  },

  async completePayment(paymentId: string) {
    const response = await api.post(`/payments/${paymentId}/complete`);
    return response.data;
  }
};

// Booking Transfer API
export const transferApi = {
  async request(bookingId: string, data: {
    toTravelDate: string;
    toRouteId: string;
    toSeatNumber: string;
    toServiceClassId?: string;
    reason: 'SCHEDULE_CONFLICT' | 'EMERGENCY' | 'PERSONAL_PREFERENCE' | 'PRICE_DIFFERENCE' | 'OTHER';
    reasonText?: string;
  }) {
    const response = await api.post(`/bookings/${bookingId}/transfers`, data);
    return response.data;
  },

  async getMyRequests() {
    const response = await api.get('/bookings/transfers/my-requests');
    return response.data;
  },

  async getById(transferId: string) {
    const response = await api.get(`/bookings/transfers/${transferId}`);
    return response.data;
  },

  async cancel(transferId: string) {
    const response = await api.delete(`/bookings/transfers/${transferId}`);
    return response.data;
  },
};

export default api;
