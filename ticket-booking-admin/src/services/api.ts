import axios from 'axios';

// Empty baseURL so all API calls use relative paths and are routed through
// the dev server proxy (setupProxy.js). This allows the site to work when
// shared via ngrok or any other tunnel without changing any URLs.
const API_URL = process.env.REACT_APP_API_URL ?? '';

const axiosInstance = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor for API calls
axiosInstance.interceptors.request.use(
  (config) => {
    // Don't send tokens for login/register endpoints - we're trying to get a new token
    const isAuthEndpoint = config.url?.includes('/api/auth/login') || 
                          config.url?.includes('/api/auth/register') ||
                          config.url?.includes('/api/auth/admin/login') ||
                          config.url?.includes('/api/auth/organizer/login') ||
                          config.url?.includes('/api/auth/organizer-employee/login') ||
                          config.url?.includes('/api/auth/gate/login');
    
    if (isAuthEndpoint) {
      return config;
    }
    
    // Detect which storage to use based on current page
    const currentPath = window.location.pathname;
    const isRestrictedRoute = currentPath.includes('/dashboard') || 
                              currentPath.includes('/admin') || 
                              currentPath.includes('/organizer') || 
                              currentPath.includes('/employee') ||
                              currentPath.includes('/gate') ||
                              currentPath.includes('/users') ||
                              currentPath.includes('/admins') ||
                              currentPath.includes('/venues') ||
                              currentPath.includes('/seats') ||
                              currentPath.includes('/recycle-bin') ||
                              currentPath.includes('/settings') ||
                              currentPath.includes('/event-assignments') ||
                              currentPath.includes('/organizer-assignment');
    
    // Check sessionStorage first for admin routes, localStorage first for customer routes
    let token = isRestrictedRoute ? sessionStorage.getItem('auth_token') : localStorage.getItem('auth_token');
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    let storageType = isRestrictedRoute ? 'sessionStorage' : 'localStorage';
    
    // If not found, check the other storage as fallback
    if (!token) {
      token = isRestrictedRoute ? localStorage.getItem('auth_token') : sessionStorage.getItem('auth_token');
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      storageType = isRestrictedRoute ? 'localStorage (fallback)' : 'sessionStorage (fallback)';
    }
    
    if (token) {
      config.headers = config.headers || {};
      config.headers['Authorization'] = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(new Error(error.message || 'Request failed'));
  }
);

// Helper to sanitize any database, SQL, or internal server tokens
function sanitizeClientErrorMessage(msg: unknown): string {
  if (!msg || typeof msg !== 'string') {
    return 'An unexpected error occurred. Please try again later.';
  }

  const lower = msg.toLowerCase();
  const sqlTokens = [
    'sql',
    'syntax error',
    'select ',
    'insert into',
    'update ',
    'delete from',
    'psqlexception',
    'sqlexception',
    'hibernate',
    'jdbc',
    'relation "',
    'table "',
    'column "',
    'org.postgresql',
    'org.hibernate',
    'org.springframework.dao',
    'violates unique',
    'foreign key constraint',
    'could not execute statement'
  ];

  if (sqlTokens.some((token) => lower.includes(token))) {
    return 'A processing error occurred. Please try again later.';
  }

  return msg;
}

// Response interceptor for API calls
axiosInstance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    
    console.error('API Error:', {
      status: error.response?.status,
      url: originalRequest?.url,
      method: originalRequest?.method,
      data: error.response?.data,
      headers: error.response?.headers
    });
    
    const requestUrl = originalRequest?.url || '';
    const isAuthEndpoint = requestUrl.includes('/api/auth/login') || 
                          requestUrl.includes('/api/auth/register') ||
                          requestUrl.includes('/api/auth/admin/login') ||
                          requestUrl.includes('/api/auth/organizer/login') ||
                          requestUrl.includes('/api/auth/organizer-employee/login') ||
                          requestUrl.includes('/api/auth/gate/login') ||
                          requestUrl.includes('/api/auth/verify-email') ||
                          requestUrl.includes('/api/auth/send-verification');

    const currentPath = window.location.pathname;
    const isLoginPage = currentPath.startsWith('/login') || currentPath.startsWith('/admin/login');
    const isPaymentVerifyEndpoint = requestUrl.includes('/api/payments/verify-by-booking');

    // If token is expired during an authenticated API call (and NOT during a login attempt
    // or payment return verification), redirect to login
    if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint && !isLoginPage && !isPaymentVerifyEndpoint) {
      // Clear from both storage types
      localStorage.removeItem('auth_token');
      localStorage.removeItem('user');
      localStorage.removeItem('user_data');
      sessionStorage.removeItem('auth_token');
      sessionStorage.removeItem('user');
      sessionStorage.removeItem('user_data');
      
      // Redirect based on which section they were on
      if (currentPath.includes('/gate')) {
        window.location.href = '/login/gate';
      } else if (currentPath.includes('/admin') || currentPath.includes('/organizer') || currentPath.includes('/employee')) {
        window.location.href = '/login/tkadmin';
      } else {
        window.location.href = '/login';
      }
      return Promise.reject(new Error('Authentication expired. Please login again.'));
    }
    
    if (error.response?.status === 403) {
    }

    if (error.response?.status === 429) {
      const retryAfter = error.response?.headers?.['retry-after'] || error.response?.data?.retryAfterSeconds;
      const rateLimitMsg = retryAfter 
        ? `Too many requests. Please slow down and try again in ${retryAfter} seconds.`
        : 'Too many requests. Please slow down and try again shortly.';
      error.message = rateLimitMsg;
      if (error.response?.data && typeof error.response.data === 'object') {
        error.response.data.message = rateLimitMsg;
      }
      return Promise.reject(error);
    }

    const data = error.response?.data;
    const rawMessage =
      (typeof data === 'string' && data) ||
      (typeof data?.message === 'string' && data.message) ||
      (typeof error.message === 'string' && error.message) ||
      'Request failed';

    const normalizedMessage = sanitizeClientErrorMessage(rawMessage);

    // Ensure error.message is always a sanitized string
    error.message = normalizedMessage;
    if (data && typeof data === 'object' && 'message' in data) {
      data.message = normalizedMessage;
    }
    
    // Preserve the original error object so that status codes and response data are accessible
    return Promise.reject(error);
  }
);

export default axiosInstance;

