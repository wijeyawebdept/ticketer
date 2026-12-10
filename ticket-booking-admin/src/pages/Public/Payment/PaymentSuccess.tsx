import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  Box,
  Container,
  Typography,
  Paper,
  Button,
  CircularProgress,
  Alert,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DownloadIcon from '@mui/icons-material/Download';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import ImageIcon from '@mui/icons-material/Image';
import CollectionsIcon from '@mui/icons-material/Collections';
import paymentService, { PaymentVerificationResponse } from '../../../services/payment.service';
import bookingService from '../../../services/booking.service';
import { Booking, BookingSeatInfo } from '../../../types';
import { useCurrency } from '../../../context/CurrencyContext';
import {
  downloadReceiptAsImage,
  downloadIndividualPassImages,
  printFormattedReceipt,
  ReceiptImageData,
} from '../../../utils/receiptImageGenerator';

const PaymentSuccess: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { formatCurrency } = useCurrency();
  const receiptRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [verificationResult, setVerificationResult] = useState<PaymentVerificationResponse | null>(null);
  const [receiptBooking, setReceiptBooking] = useState<Booking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadMenuAnchor, setDownloadMenuAnchor] = useState<null | HTMLElement>(null);
  const [downloadingImage, setDownloadingImage] = useState(false);

  const bookingId = searchParams.get('bookingId');
  const resultIndicator = searchParams.get('resultIndicator') || undefined;
  const sessionId =
    searchParams.get('sessionId') ||
    (location.state as any)?.sessionId ||
    localStorage.getItem('mpgs_sessionId');

  const verifyPayment = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const effectiveBookingId = bookingId || localStorage.getItem('ticketer_pending_booking_id');
      let result: PaymentVerificationResponse | undefined;

      if (effectiveBookingId) {
        const retryDelaysMs = [2000, 4000];
        const maxAttempts = retryDelaysMs.length + 1;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          try {
            result = await paymentService.verifyPaymentByBooking(effectiveBookingId, resultIndicator);
            // Mobile browsers often reopen the gateway return URL (3DS app-switch,
            // back-forward cache). If the check is inconclusive (ERROR), retry before
            // reporting failure.
            if (!result.success && result.status === 'ERROR' && attempt < maxAttempts - 1) {
              await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
              continue;
            }
            break;
          } catch (attemptErr: any) {
            const status = attemptErr?.response?.status;
            const isTransient = !attemptErr?.response || status >= 500 || status === 429;
            if (isTransient && attempt < maxAttempts - 1) {
              await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
              continue;
            }
            throw attemptErr;
          }
        }
      } else if (sessionId) {
        result = await paymentService.verifyPayment(sessionId);
        localStorage.removeItem('mpgs_sessionId');
      } else {
        setError('No payment session found. Please check your bookings.');
        setLoading(false);
        return;
      }

      if (!result) {
        setError('Failed to verify payment. Please try again or contact support.');
        return;
      }

      setVerificationResult(result);
      if (result.success) {
        // Booking is confirmed - a pending-booking marker is no longer needed.
        localStorage.removeItem('ticketer_pending_booking_id');
        localStorage.removeItem('mpgs_sessionId');
        // Drop any leftover seat/ticket-selection state so the selection
        // pages don't restore purchased seats or ticket quantities if the
        // user navigates back.
        try {
          Object.keys(sessionStorage)
            .filter(
              key =>
                key.startsWith('ticketer_active_selection_') ||
                key.startsWith('event_selection_') ||
                key === 'pendingSeatBooking'
            )
            .forEach(key => sessionStorage.removeItem(key));
        } catch {
          // sessionStorage unavailable - nothing to clean up
        }
      } else {
        setError(result.message || 'Payment verification failed');
        // Release seats only when the gateway explicitly declined the payment.
        // An inconclusive ERROR may still settle as successful, so cancelling
        // then would wrongly void a paid booking.
        if (result.status === 'FAILED') {
          const pendingBookingId = localStorage.getItem('ticketer_pending_booking_id');
          if (pendingBookingId) {
            paymentService
              .cancelPayment(pendingBookingId)
              // Keep the marker on failure so a later visit retries the release
              .then(() => localStorage.removeItem('ticketer_pending_booking_id'))
              .catch(() => {});
          }
        }
      }
    } catch (err: any) {
      const serverMessage = err?.response?.data?.message;
      setError(
        typeof serverMessage === 'string' && serverMessage.trim()
          ? serverMessage
          : 'Failed to verify payment. Please try again or contact support.'
      );
    } finally {
      setLoading(false);
    }
  }, [bookingId, resultIndicator, sessionId]);

  useEffect(() => {
    verifyPayment();
  }, [verifyPayment]);

  // Verification response carries no QR data, so pull the confirmed booking to
  // get the per-ticket QR codes for the receipt (only when authenticated so we
  // never trigger a 401 redirect away from a mobile receipt confirmed via resultIndicator).
  const confirmedBookingId = verificationResult?.bookingId || bookingId;

  useEffect(() => {
    if (!verificationResult?.success || !confirmedBookingId) return;
    const hasAuthToken = Boolean(localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token'));
    if (!hasAuthToken) return;
    let cancelled = false;

    const loadReceiptBooking = async () => {
      try {
        const data: any = await bookingService.getAllBookings();
        const list: Booking[] = Array.isArray(data) ? data : data?.content || [];
        const match = list.find(b => b.bookingId === confirmedBookingId || (b as any).id === confirmedBookingId);
        if (!cancelled && match) setReceiptBooking(match);
      } catch {
        // Receipt still renders from verification data without QR codes
      }
    };

    loadReceiptBooking();
    return () => {
      cancelled = true;
    };
  }, [verificationResult, confirmedBookingId]);

  const buildReceiptImageData = (): ReceiptImageData | null => {
    if (!verificationResult) return null;
    const vr = verificationResult;
    const seats = receiptBooking?.seats || [];
    const passes = seats.map((seat) => ({
      seatLabel: getSeatLabel(seat),
      section: seat.section,
      ticketCode: seat.ticketCode,
      qrBase64: seat.ticketQrCodeBase64 || receiptBooking?.qrCodeBase64,
    }));

    return {
      bookingReference: vr.bookingReference || receiptBooking?.bookingReference || 'N/A',
      statusLabel: 'PAYMENT CONFIRMED',
      eventName: vr.eventName || receiptBooking?.eventName,
      eventDate: vr.eventDate || receiptBooking?.scheduleDate,
      eventTime: vr.eventTime || receiptBooking?.scheduleStartTime,
      venueName: vr.venueName || receiptBooking?.venueName,
      ticketCount: vr.ticketCount ?? receiptBooking?.ticketCount ?? (seats.length || undefined),
      passes,
      fallbackLines: vr.seatDetails ? vr.seatDetails.split('\n').filter(Boolean) : undefined,
      fallbackQrBase64: receiptBooking?.qrCodeBase64,
      amountFormatted: formatCurrency(vr.amount ?? receiptBooking?.totalAmount ?? 0),
      discountLabel:
        Number(vr.discountAmount || 0) > 0
          ? `Discount${vr.discountInfo ? ` (${vr.discountInfo})` : ''}`
          : undefined,
      discountFormatted:
        Number(vr.discountAmount || 0) > 0
          ? `- ${formatCurrency(vr.discountAmount!)}`
          : undefined,
      paymentStatus: 'PAID',
      transactionId: vr.transactionId,
      paymentDate: vr.paymentDate,
    };
  };

  const handleDownloadPdf = () => {
    setDownloadMenuAnchor(null);
    const data = buildReceiptImageData();
    if (data) {
      printFormattedReceipt(data);
    } else {
      setTimeout(() => window.print(), 100);
    }
  };

  const handleDownloadReceiptImage = async () => {
    setDownloadMenuAnchor(null);
    const data = buildReceiptImageData();
    if (!data) return;
    setDownloadingImage(true);
    try {
      await downloadReceiptAsImage(data);
    } catch (err) {
      console.error('Failed to save receipt as image:', err);
    } finally {
      setDownloadingImage(false);
    }
  };

  const handleDownloadPassImages = async () => {
    setDownloadMenuAnchor(null);
    const data = buildReceiptImageData();
    if (!data) return;
    setDownloadingImage(true);
    try {
      await downloadIndividualPassImages(data);
    } catch (err) {
      console.error('Failed to save ticket pass images:', err);
    } finally {
      setDownloadingImage(false);
    }
  };

  const handleViewBookings = () => navigate('/bookings');
  const handleGoHome = () => navigate('/');

  if (loading) {
    return (
      <Box sx={{ bgcolor: '#242a33', minHeight: '100vh' }}>
        <Container maxWidth="sm">
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: 2 }}>
            <CircularProgress size={60} sx={{ color: '#ff1955' }} />
            <Typography variant="h6" sx={{ color: 'rgba(255,255,255,0.7)' }}>Verifying your payment...</Typography>
          </Box>
        </Container>
      </Box>
    );
  }

  const r = verificationResult;

  return (
    <>
      {/* ── Print-only global styles ── */}
      <style>{`
        @media print {
          @page { margin: 8mm; }
          body { background: #ffffff !important; }
          body * { visibility: hidden !important; }
          #print-receipt, #print-receipt * {
            visibility: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #print-receipt {
            position: absolute !important;
            top: 0 !important; left: 0 !important;
            width: 100% !important;
            background: #1b222c !important;
            break-inside: avoid;
          }
          #print-receipt > div { margin-bottom: 0 !important; }
          .no-print { display: none !important; }
        }
      `}</style>

      <Box sx={{ bgcolor: '#242a33', minHeight: '100vh' }}>
        <Container maxWidth="sm">
          <Box sx={{ py: 4 }}>
            <Paper
            elevation={3}
            sx={{
              p: { xs: 2, sm: 4 },
              textAlign: 'center',
              borderRadius: 3,
              bgcolor: '#1b222c',
              color: '#ffffff',
              border: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            {r?.success ? (
              <>
                <CheckCircleIcon sx={{ fontSize: 72, color: '#4ade80', mb: 1.5 }} />
                <Typography variant="h4" gutterBottom sx={{ color: '#ffffff', fontWeight: 800 }}>
                  Payment Successful!
                </Typography>
                <Typography variant="body1" sx={{ color: 'rgba(255,255,255,0.6)', mb: 3 }}>
                  Thank you for your purchase. Your booking has been confirmed.
                </Typography>

                {/* ── Printable branded e-ticket ── */}
                <div id="print-receipt" ref={receiptRef}>
                  <div
                    style={{
                      background: '#1b222c',
                      border: '1px solid rgba(255,25,85,0.35)',
                      borderRadius: 12,
                      overflow: 'hidden',
                      textAlign: 'left',
                      marginBottom: 12,
                    }}
                  >
                    {/* Header band */}
                    <div
                      style={{
                        background: 'linear-gradient(135deg, #33101c 0%, #1b222c 65%)',
                        borderBottom: '3px solid #ff1955',
                        padding: '22px 24px 18px',
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: 8, color: '#ffffff', lineHeight: 1 }}>
                        TICKETER
                      </div>
                      <div
                        style={{
                          fontSize: 10,
                          letterSpacing: 3,
                          color: 'rgba(255,255,255,0.45)',
                          textTransform: 'uppercase',
                          marginTop: 6,
                        }}
                      >
                        Official E-Ticket · Payment Receipt
                      </div>
                    </div>

                    {/* Status + reference */}
                    <div style={{ padding: '18px 24px', textAlign: 'center', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          border: '1px solid rgba(102,187,106,0.45)',
                          background: 'rgba(102,187,106,0.12)',
                          color: '#7bd88f',
                          borderRadius: 999,
                          padding: '4px 16px',
                          fontSize: 11,
                          fontWeight: 700,
                          letterSpacing: 1.5,
                        }}
                      >
                        ✓ PAYMENT CONFIRMED
                      </span>
                      <div
                        style={{
                          fontSize: 10,
                          letterSpacing: 2,
                          color: 'rgba(255,255,255,0.45)',
                          textTransform: 'uppercase',
                          marginTop: 14,
                        }}
                      >
                        Booking Reference
                      </div>
                      <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: 5, color: '#ff1955', marginTop: 2 }}>
                        {r.bookingReference}
                      </div>
                    </div>

                    {/* Event details */}
                    {(r.eventName || r.eventDate || r.venueName) && (
                      <div style={{ padding: '14px 24px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                        <SectionLabel>Event Details</SectionLabel>
                        {r.eventName && <TicketRow label="Event" value={r.eventName} />}
                        {r.eventDate && <TicketRow label="Date" value={r.eventDate} />}
                        {r.eventTime && <TicketRow label="Time" value={r.eventTime} />}
                        {r.venueName && <TicketRow label="Venue" value={r.venueName} />}
                        {r.ticketCount != null && <TicketRow label="Tickets" value={String(r.ticketCount)} />}
                      </div>
                    )}

                    {/* E-tickets with QR codes */}
                    {(r.seatDetails || (receiptBooking?.seats?.length ?? 0) > 0) && (
                      <div style={{ padding: '14px 24px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                        <SectionLabel>E-Tickets & QR Codes</SectionLabel>
                        {receiptBooking && receiptBooking.seats && receiptBooking.seats.length > 0 ? (
                          receiptBooking.seats.map((seat, i) => (
                            <div
                              key={seat.bookingSeatId || i}
                              style={{
                                display: 'flex',
                                alignItems: 'stretch',
                                background: '#151a22',
                                border: '1px solid rgba(255,25,85,0.25)',
                                borderRadius: 10,
                                marginBottom: 10,
                                breakInside: 'avoid',
                              }}
                            >
                              <div style={{ flex: 1, minWidth: 0, padding: '14px 16px' }}>
                                <div
                                  style={{
                                    fontSize: 9,
                                    letterSpacing: 1.5,
                                    color: 'rgba(255,255,255,0.4)',
                                    textTransform: 'uppercase',
                                    fontWeight: 700,
                                  }}
                                >
                                  Pass {i + 1} of {receiptBooking.seats!.length}
                                </div>
                                <div style={{ fontSize: 17, fontWeight: 800, color: '#ffffff', marginTop: 4 }}>
                                  {getSeatLabel(seat)}
                                </div>
                                {seat.section && (
                                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', marginTop: 2 }}>
                                    Section: {seat.section}
                                  </div>
                                )}
                                {seat.ticketCode && (
                                  <div
                                    style={{
                                      fontFamily: 'monospace',
                                      fontSize: 13,
                                      fontWeight: 700,
                                      color: '#fcd0a5',
                                      marginTop: 10,
                                    }}
                                  >
                                    {seat.ticketCode}
                                  </div>
                                )}
                              </div>
                              {(seat.ticketQrCodeBase64 || receiptBooking.qrCodeBase64) && (
                                <div
                                  style={{
                                    borderLeft: '1px dashed rgba(255,255,255,0.2)',
                                    padding: '12px 14px',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: 5,
                                    flexShrink: 0,
                                  }}
                                >
                                  <div style={{ background: '#ffffff', padding: 5, borderRadius: 6, lineHeight: 0 }}>
                                    <img
                                      src={`data:image/png;base64,${seat.ticketQrCodeBase64 || receiptBooking.qrCodeBase64}`}
                                      alt={`QR for ${seat.ticketCode || 'ticket'}`}
                                      style={{ width: 96, height: 96, display: 'block' }}
                                    />
                                  </div>
                                  <div
                                    style={{
                                      fontSize: 7,
                                      letterSpacing: 1,
                                      color: 'rgba(255,255,255,0.4)',
                                      textTransform: 'uppercase',
                                    }}
                                  >
                                    Scan at entrance
                                  </div>
                                </div>
                              )}
                            </div>
                          ))
                        ) : (
                          <>
                            {r.seatDetails &&
                              r.seatDetails.split('\n').map((line, i) => (
                                <TicketRow key={i} label="Ticket" value={line} />
                              ))}
                            {receiptBooking?.qrCodeBase64 && (
                              <div style={{ textAlign: 'center', marginTop: 12 }}>
                                <div
                                  style={{
                                    background: '#ffffff',
                                    padding: 8,
                                    borderRadius: 8,
                                    display: 'inline-block',
                                    lineHeight: 0,
                                  }}
                                >
                                  <img
                                    src={`data:image/png;base64,${receiptBooking.qrCodeBase64}`}
                                    alt="Booking QR"
                                    style={{ width: 140, height: 140, display: 'block' }}
                                  />
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {/* Payment details */}
                    <div style={{ padding: '14px 24px' }}>
                      <SectionLabel>Payment Details</SectionLabel>
                      <TicketRow label="Amount Paid" value={formatCurrency(r.amount ?? 0)} accent />
                      {Boolean(Number(r.discountAmount || 0) > 0) && (
                        <TicketRow
                          label={`Discount${r.discountInfo ? ` (${r.discountInfo})` : ''}`}
                          value={`- ${formatCurrency(r.discountAmount!)}`}
                        />
                      )}
                      <TicketRow label="Status" value="PAID" />
                      {r.transactionId && <TicketRow label="Transaction ID" value={r.transactionId} />}
                      {r.paymentDate && <TicketRow label="Payment Date" value={r.paymentDate} />}
                    </div>

                    {/* Footer band */}
                    <div
                      style={{
                        background: '#151a22',
                        borderTop: '1px solid rgba(255,255,255,0.08)',
                        padding: '14px 24px',
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: 10, lineHeight: 1.5, color: 'rgba(255,255,255,0.45)' }}>
                        Present the QR code of each pass at the venue entrance. This e-ticket is your proof of purchase.
                      </div>
                      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 3, color: '#ff1955', marginTop: 6 }}>
                        TICKETER.LK
                      </div>
                    </div>
                  </div>
                </div>

                <Alert severity="info" sx={{ mb: 3, textAlign: 'left' }} className="no-print">
                  A confirmation email has been sent to your registered email address with your ticket details.
                </Alert>

                {/* Action Buttons */}
                <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center', flexWrap: 'wrap', mt: 1 }} className="no-print">
                  <Button
                    variant="contained"
                    startIcon={downloadingImage ? <CircularProgress size={18} color="inherit" /> : <DownloadIcon />}
                    endIcon={<ArrowDropDownIcon />}
                    onClick={(e) => setDownloadMenuAnchor(e.currentTarget)}
                    disabled={downloadingImage}
                    size="large"
                    sx={{ bgcolor: '#ff1955', '&:hover': { bgcolor: '#e0154b' } }}
                  >
                    {downloadingImage ? 'Saving Image...' : 'Download Receipt'}
                  </Button>
                  <Menu
                    anchorEl={downloadMenuAnchor}
                    open={Boolean(downloadMenuAnchor)}
                    onClose={() => setDownloadMenuAnchor(null)}
                    PaperProps={{
                      sx: {
                        bgcolor: '#1b222c',
                        color: '#ffffff',
                        border: '1px solid rgba(255,25,85,0.3)',
                        minWidth: 240,
                      },
                    }}
                  >
                    <MenuItem onClick={handleDownloadReceiptImage}>
                      <ListItemIcon>
                        <ImageIcon fontSize="small" sx={{ color: '#ff1955' }} />
                      </ListItemIcon>
                      <ListItemText
                        primary="Save as Image (PNG)"
                        secondary="Full receipt with all QR codes"
                        secondaryTypographyProps={{ sx: { color: 'rgba(255,255,255,0.55)', fontSize: '0.72rem' } }}
                      />
                    </MenuItem>
                    {(receiptBooking?.seats?.length ?? 0) > 1 && (
                      <MenuItem onClick={handleDownloadPassImages}>
                        <ListItemIcon>
                          <CollectionsIcon fontSize="small" sx={{ color: '#fcd0a5' }} />
                        </ListItemIcon>
                        <ListItemText
                          primary={`Save ${receiptBooking!.seats!.length} Individual Passes (PNG)`}
                          secondary="One image per ticket to share easily"
                          secondaryTypographyProps={{ sx: { color: 'rgba(255,255,255,0.55)', fontSize: '0.72rem' } }}
                        />
                      </MenuItem>
                    )}
                    <MenuItem onClick={handleDownloadPdf}>
                      <ListItemIcon>
                        <PictureAsPdfIcon fontSize="small" sx={{ color: '#60a5fa' }} />
                      </ListItemIcon>
                      <ListItemText
                        primary="Save as PDF / Print"
                        secondary="Open browser print dialog"
                        secondaryTypographyProps={{ sx: { color: 'rgba(255,255,255,0.55)', fontSize: '0.72rem' } }}
                      />
                    </MenuItem>
                  </Menu>
                  <Button
                    variant="contained"
                    onClick={handleViewBookings}
                    size="large"
                    sx={{ bgcolor: '#ffffff', color: '#1b222c', '&:hover': { bgcolor: '#e8e8e8' } }}
                  >
                    View My Bookings
                  </Button>
                  <Button
                    variant="outlined"
                    onClick={handleGoHome}
                    size="large"
                    sx={{ color: '#ffffff', borderColor: 'rgba(255,255,255,0.4)', '&:hover': { borderColor: '#ffffff' } }}
                  >
                    Back to Home
                  </Button>
                </Box>
              </>
            ) : (
              <>
                <Alert severity="warning" sx={{ mb: 3 }}>
                  {error || 'Payment verification failed. Please check your booking status.'}
                </Alert>
                <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center', flexWrap: 'wrap', mt: 3 }}>
                  <Button
                    variant="contained"
                    onClick={verifyPayment}
                    size="large"
                    sx={{ bgcolor: '#ff1955', '&:hover': { bgcolor: '#e0154b' } }}
                  >
                    Retry Verification
                  </Button>
                  <Button variant="contained" color="primary" onClick={handleViewBookings} size="large">
                    Check Booking Status
                  </Button>
                  <Button
                    variant="outlined"
                    onClick={handleGoHome}
                    size="large"
                    sx={{ color: '#ffffff', borderColor: 'rgba(255,255,255,0.4)', '&:hover': { borderColor: '#ffffff' } }}
                  >
                    Back to Home
                  </Button>
                </Box>
              </>
            )}
          </Paper>
          </Box>
        </Container>
      </Box>
    </>
  );
};

/** Small helper row for the receipt */
const getSeatLabel = (seat: BookingSeatInfo): string => {
  if (seat.isSharedAreaTicket) return `Shared Area #${seat.sharedAreaNumber || 1}`;
  if (seat.seatNumber) return `Seat ${seat.seatNumber}${seat.seatRow ? ` (Row ${seat.seatRow})` : ''}`;
  return seat.venueSeatId || 'Ticket';
};

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    style={{
      fontSize: 10,
      letterSpacing: 2,
      textTransform: 'uppercase',
      fontWeight: 700,
      color: 'rgba(255,255,255,0.45)',
      marginBottom: 8,
    }}
  >
    {children}
  </div>
);

const TicketRow: React.FC<{ label: string; value: string; accent?: boolean }> = ({ label, value, accent }) => (
  <div
    style={{
      display: 'flex',
      justifyContent: 'space-between',
      gap: 16,
      padding: '6px 0',
      borderBottom: '1px solid rgba(255,255,255,0.06)',
    }}
  >
    <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', flexShrink: 0 }}>{label}</span>
    <span
      style={{
        fontSize: 12,
        fontWeight: 700,
        color: accent ? '#ff1955' : '#ffffff',
        textAlign: 'right',
        wordBreak: 'break-word',
      }}
    >
      {value}
    </span>
  </div>
);

export default PaymentSuccess;

