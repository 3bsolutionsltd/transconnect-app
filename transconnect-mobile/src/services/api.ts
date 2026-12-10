import axios from 'axios';
import Constants from 'expo-constants';
import { secureStorage } from './storage';

// Use environment variable first, then Expo config, then default to VPS
export const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ||
  Constants.expoConfig?.extra?.apiUrl || 
  'https://api.transconnect.app/api';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor to add auth token
apiClient.interceptors.request.use(async (config) => {
  try {
    const token = await secureStorage.getItem('auth_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  } catch (error) {
    console.error('Error getting auth token:', error);
  }

  // Bodies are never logged: they carry passwords and payment details.
  if (__DEV__) {
    console.log('API Request:', {
      method: config.method,
      url: `${config.baseURL}${config.url}`,
      params: config.params,
    });
  }

  return config;
});

// Track if we're currently refreshing to avoid multiple refresh attempts
let isRefreshing = false;
let failedQueue: Array<{ resolve: (value?: any) => void; reject: (reason?: any) => void }> = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

// Response interceptor for error handling and token refresh
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Log detailed error information
    if (error.response) {
      console.error('API Error Response:', {
        status: error.response.status,
        statusText: error.response.statusText,
        data: error.response.data,
        headers: error.response.headers,
      });
    } else if (error.request) {
      console.error('API No Response:', error.request);
    } else {
      console.error('API Error:', error.message);
    }

    if (__DEV__) {
      console.error('API Request Info:', {
        method: originalRequest?.method,
        url: originalRequest?.url,
        baseURL: originalRequest?.baseURL,
        params: originalRequest?.params,
      });
    }

    if (error.response?.status === 401 && !originalRequest._retry) {
      // Check if error indicates token expired
      const errorCode = error.response?.data?.code;
      const isTokenExpired = errorCode === 'TOKEN_EXPIRED' || errorCode === 'INVALID_TOKEN';

      if (isTokenExpired) {
        if (isRefreshing) {
          // If already refreshing, queue this request
          return new Promise((resolve, reject) => {
            failedQueue.push({ resolve, reject });
          })
            .then(token => {
              originalRequest.headers['Authorization'] = 'Bearer ' + token;
              return apiClient(originalRequest);
            })
            .catch(err => {
              return Promise.reject(err);
            });
        }

        originalRequest._retry = true;
        isRefreshing = true;

        try {
          console.log('🔄 Attempting to refresh token...');
          const token = await secureStorage.getItem('auth_token');
          
          if (!token) {
            throw new Error('No token to refresh');
          }

          // Call refresh endpoint
          const response = await apiClient.post('/auth/refresh', {}, {
            headers: { Authorization: `Bearer ${token}` }
          });

          const { token: newToken, expiresAt } = response.data;
          
          // Store new token and expiry
          await secureStorage.setItem('auth_token', newToken);
          await secureStorage.setItem('token_expires_at', expiresAt);
          
          console.log('✅ Token refreshed successfully');
          
          // Update the authorization header
          originalRequest.headers['Authorization'] = 'Bearer ' + newToken;
          
          processQueue(null, newToken);
          
          // Retry the original request
          return apiClient(originalRequest);
        } catch (refreshError) {
          console.error('❌ Token refresh failed:', refreshError);
          processQueue(refreshError, null);
          
          // Clear auth data and force re-login
          try {
            await secureStorage.clear();
          } catch (e) {
            console.error('Error clearing auth data:', e);
          }
          
          return Promise.reject(refreshError);
        } finally {
          isRefreshing = false;
        }
      } else {
        // Not a token expiry error, clear auth data
        try {
          await secureStorage.clear();
          // Note: Navigation to login should be handled by auth context
        } catch (e) {
          console.error('Error clearing auth data:', e);
        }
      }
    }
    return Promise.reject(error);
  }
);

// Auth API
export const authApi = {
  login: (credentials: { email: string; password: string }) =>
    apiClient.post('/auth/login', credentials),
  
  register: (userData: any) =>
    apiClient.post('/auth/register', userData),

  verifyEmailOtp: (payload: { email: string; otp: string }) =>
    apiClient.post('/auth/verify-email-otp', payload),

  resendEmailVerification: (email: string) =>
    apiClient.post('/auth/resend-email-verification', { email }),
  
  getCurrentUser: () =>
    apiClient.get('/auth/me'),
  
  updateProfile: (profileData: { firstName?: string; lastName?: string; phone?: string }) =>
    apiClient.put('/auth/profile', profileData),
  
  forgotPassword: (email: string) =>
    apiClient.post('/auth/forgot-password', { email }),
  
  refreshToken: () =>
    apiClient.post('/auth/refresh'),
};

// Routes API
export const routesApi = {
  searchRoutes: (params: { from: string; to: string; date?: string }) =>
    apiClient.get('/routes', { 
      params: { 
        origin: params.from, 
        destination: params.to,
        ...(params.date ? { travelDate: params.date } : {})
      } 
    }),
  
  getRouteDetails: (routeId: string, travelDate?: string) =>
    apiClient.get(`/routes/${routeId}`, { 
      params: travelDate ? { travelDate } : {} 
    }),
  
  getSmartSearch: (origin: string, destination: string, travelDate?: string) =>
    apiClient.get('/routes', { 
      params: { 
        origin, 
        destination,
        ...(travelDate ? { travelDate } : {})
      } 
    }),
  
  getAllRoutes: (params?: { origin?: string; destination?: string; travelDate?: string }) =>
    apiClient.get('/routes', { params }),
};

export const customerCommunicationsApi = {
  getPublic: (operatorId?: string) =>
    apiClient.get('/customer-communications/public', {
      params: operatorId ? { operatorId } : undefined,
    }),
};

// Bookings API
export const bookingsApi = {
  createBooking: (bookingData: any) =>
    apiClient.post('/bookings', bookingData),

  createRoundTripBooking: (bookingData: any) =>
    apiClient.post('/bookings/round-trip', bookingData),

  getSeatAvailability: (routeId: string, travelDate: string) =>
    apiClient.get(`/bookings/route/${routeId}/seats`, { params: { travelDate } }),
  
  getBookings: () =>
    apiClient.get('/bookings/my-bookings'),
  
  getBookingDetails: (bookingId: string) =>
    apiClient.get(`/bookings/${bookingId}`),
  
  cancelBooking: (bookingId: string) =>
    apiClient.put(`/bookings/${bookingId}/cancel`),
  
  initiatePayment: (paymentData: any) =>
    apiClient.post('/payments/initiate', paymentData),
  
  verifyPayment: (reference: string) =>
    apiClient.get(`/payments/verify/${reference}`),
};

// Payments API
export const paymentsApi = {
  initiatePayment: (paymentData: any) =>
    apiClient.post('/payments/initiate', paymentData),

  quote: (paymentData: any) =>
    apiClient.post('/payments/quote', paymentData),
  
  getPaymentStatus: (paymentId: string) =>
    apiClient.get(`/payments/${paymentId}/status`),
  
  getSupportedMethods: () =>
    apiClient.get('/payments/methods'),
};

// Booking Transfers API
export const transfersApi = {
  requestTransfer: (bookingId: string, transferData: {
    toTravelDate: string;
    toRouteId: string;
    toSeatNumber: string;
    toServiceClassId?: string;
    reason: 'SCHEDULE_CONFLICT' | 'EMERGENCY' | 'PERSONAL_PREFERENCE' | 'PRICE_DIFFERENCE' | 'OTHER';
    reasonText?: string;
  }) =>
    apiClient.post(`/bookings/${bookingId}/transfers`, transferData),

  getMyTransfers: () =>
    apiClient.get('/bookings/transfers/my-requests'),

  getTransferById: (transferId: string) =>
    apiClient.get(`/bookings/transfers/${transferId}`),

  cancelTransfer: (transferId: string) =>
    apiClient.delete(`/bookings/transfers/${transferId}`),
};

export const ticketOwnershipTransfersApi = {
  request: (bookingId: string, recipient: {
    recipientFirstName: string;
    recipientLastName: string;
    recipientPhone: string;
  }) => apiClient.post(`/bookings/${bookingId}/ownership-transfers`, recipient),

  getIncoming: () => apiClient.get('/bookings/ownership-transfers/incoming'),

  getOutgoing: () => apiClient.get('/bookings/ownership-transfers/outgoing'),

  accept: (transferId: string) =>
    apiClient.post(`/bookings/ownership-transfers/${transferId}/accept`),

  decline: (transferId: string) =>
    apiClient.post(`/bookings/ownership-transfers/${transferId}/decline`),

  cancel: (transferId: string) =>
    apiClient.delete(`/bookings/ownership-transfers/${transferId}`),
};

// QR API
export const qrApi = {
  validateQR: (qrData: string) =>
    apiClient.post('/qr/validate', { qrData }),
};