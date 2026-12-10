import api from './api';

// Types for MPGS Payment Integration
export interface CustomerInfo {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  nic?: string;
}

export interface SharedAreaTicketRequest {
  categoryId?: string;
  categoryName: string;
  sharedAreaNumber: number;
  ticketCount: number;
  pricePerTicket: number;
}

export interface InitiatePaymentRequest {
  eventId: string;
  scheduleId: string;
  seatIds?: string[];
  sharedAreaTickets?: SharedAreaTicketRequest[];
  totalAmount: number;
  amountInLkr?: number;
  discountAmount?: number;
  discountInfo?: string;
  promoCode?: string;
  promoDiscountAmount?: number;
  currency: string;
  customerInfo: CustomerInfo;
  requestSeparateTickets?: boolean;

  returnUrl: string;
  cancelUrl: string;
}

export interface MPGSSessionResponse {
  sessionId: string;
  merchantId: string;
  checkoutScriptUrl: string;
  amount: number;
  currency: string;
  bookingId: string;
  successUrl: string;
  cancelUrl: string;
  errorUrl: string;
  orderReference?: string;
}

export interface PaymentVerificationResponse {
  success: boolean;
  status: string;
  transactionId?: string;
  bookingId?: string;
  bookingReference?: string;
  message: string;
  amount?: number;
  discountAmount?: number;
  discountInfo?: string;
  paymentMethod?: string;
  // Receipt fields
  eventName?: string;
  eventDate?: string;
  eventTime?: string;
  venueName?: string;
  ticketCount?: number;
  seatDetails?: string;
  paymentDate?: string;
}

export interface RefundRequest {
  bookingId: string;
  amount?: number;
  reason: string;
  notes?: string;
}

// Declare MPGS Checkout on window
declare global {
  interface Window {
    Checkout?: {
      configure: (config: any) => void;
      showPaymentPage: () => void;
    };
  }
}

class PaymentService {
async initiatePayment(request: InitiatePaymentRequest): Promise<MPGSSessionResponse> {
  const returnUrl = `${window.location.origin}/booking/payment-success`;
  const cancelUrl = `${window.location.origin}/booking/payment-cancel`;

  const response = await api.post<MPGSSessionResponse>('/api/payments/initiate', {
    ...request,
    returnUrl,
    cancelUrl,
  });

  return response.data;
}

    async verifyPayment(sessionId: string): Promise<PaymentVerificationResponse> {
    const response = await api.get<PaymentVerificationResponse>(
      `/api/payments/verify?sessionId=${encodeURIComponent(sessionId)}`
    );
    return response.data;
  }

  async verifyPaymentByBooking(bookingId: string, resultIndicator?: string): Promise<PaymentVerificationResponse> {
    const params = new URLSearchParams({ bookingId });
    if (resultIndicator) params.append('resultIndicator', resultIndicator);
    const response = await api.get<PaymentVerificationResponse>(
      `/api/payments/verify-by-booking?${params.toString()}`
    );
    return response.data;
  }

  async getPaymentStatus(sessionId: string): Promise<PaymentVerificationResponse> {
    const response = await api.get<PaymentVerificationResponse>(
      `/api/payments/status?sessionId=${encodeURIComponent(sessionId)}`
    );
    return response.data;
  }

  async cancelPayment(bookingId: string): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>(
      `/api/payments/cancel?bookingId=${encodeURIComponent(bookingId)}`
    );
    return response.data;
  }

  /**
   * Fire-and-forget cancel that survives page unload / SPA navigation via fetch keepalive.
   */
  cancelPaymentKeepAlive(bookingId: string): void {
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
      if (!token) return;
      const baseUrl = process.env.REACT_APP_API_URL ?? '';
      fetch(`${baseUrl}/api/payments/cancel?bookingId=${encodeURIComponent(bookingId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        keepalive: true,
      })
        .then((res) => {
          if (res.ok) {
            localStorage.removeItem('ticketer_pending_booking_id');
            localStorage.removeItem('mpgs_sessionId');
          }
        })
        .catch(() => {});
    } catch {
      // Ignore; server-side sweep or next page load will retry
    }
  }

  loadMPGSScript(scriptUrl: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const existingScript = document.getElementById('mpgs-checkout-script');
      if (existingScript) {
        if (!existingScript.getAttribute('data-cancel')) {
          existingScript.setAttribute('data-cancel', 'mpgsCancelCallback');
        }
        if (!existingScript.getAttribute('data-error')) {
          existingScript.setAttribute('data-error', 'mpgsErrorCallback');
        }
        resolve();
        return;
      }

      const script = document.createElement('script');
      script.id = 'mpgs-checkout-script';
      script.src = scriptUrl;
      script.async = true;
      script.setAttribute('data-cancel', 'mpgsCancelCallback');
      script.setAttribute('data-error', 'mpgsErrorCallback');
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Failed to load MPGS script'));
      document.head.appendChild(script);
    });
  }

  /**
   * Opens MPGS Hosted Checkout payment page.
   * For MPGS v67+, only session.id is passed to configure().
   * All order details are sent during session creation on the backend.
   */
  startCheckout(
    session: MPGSSessionResponse,
    callbacks?: { onCancel?: () => void; onError?: (error?: any) => void }
  ) {
    if (!(window as any).Checkout) {
      return;
    }

    (window as any).mpgsCancelCallback = () => {
      if (callbacks?.onCancel) {
        callbacks.onCancel();
      } else {
        const pendingId = localStorage.getItem('ticketer_pending_booking_id');
        if (pendingId) {
          this.cancelPayment(pendingId)
            .then(() => {
              localStorage.removeItem('ticketer_pending_booking_id');
              localStorage.removeItem('mpgs_sessionId');
            })
            .catch(() => {});
        }
      }
    };

    (window as any).mpgsErrorCallback = (error: any) => {
      if (callbacks?.onError) {
        callbacks.onError(error);
      } else if (callbacks?.onCancel) {
        callbacks.onCancel();
      }
    };
    
    (window as any).Checkout.configure({
      session: { id: session.sessionId }
    });

    if (typeof (window as any).Checkout.showLightbox === 'function') {
      (window as any).Checkout.showLightbox();
    } else {
      (window as any).Checkout.showPaymentPage();
    }
  }

  /**
   * Initiates a refund for a booking
   */
  async initiateRefund(request: RefundRequest): Promise<PaymentVerificationResponse> {
    const response = await api.post<PaymentVerificationResponse>('/api/refunds/initiate', request);
    return response.data;
  }

  /**
   * Gets the refund status for a booking
   */
  async getRefundStatus(bookingId: string): Promise<PaymentVerificationResponse> {
    const response = await api.get<PaymentVerificationResponse>(`/api/refunds/booking/${bookingId}`);
    return response.data;
  }
}

const paymentService = new PaymentService();
export default paymentService;

