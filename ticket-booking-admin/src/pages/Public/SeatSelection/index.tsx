import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  Box,
  Container,
  Typography,
  IconButton,
  CircularProgress,
  Chip,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@mui/material';
import { 
  ArrowBack as ArrowBackIcon,
  Event as EventIcon,
  LocationOn as LocationOnIcon,
  ShoppingCart as ShoppingCartIcon
} from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PublicNavbar from '../../../components/public/PublicNavbar';
import VenueSeatMap from '../../../components/VenueSeatMap/VenueSeatMap';
import { venueSeatService } from '../../../services/venueSeatService';
import axiosInstance from '../../../services/api';
import paymentService, { InitiatePaymentRequest } from '../../../services/payment.service';
import { useAuth } from '../../../context/AuthContext';
import { calculateTimeRemaining, formatCountdown, getCountdownStatus } from '../../../utils/countdownFormatter';
import { formatTimeString } from '../../../utils/formatters';
import CheckoutModal from '../../../components/CheckoutModal';
import systemSettingService from '../../../services/systemSetting.service';
import { useCurrency } from '../../../context/CurrencyContext';
import './SeatSelection.css';

interface EventDetails {
  id: number;
  title: string;
  venue: string;
  venueAddress?: string;
  date: string;
  time: string;
  eventId?: string;
  ticketCutoffTime?: string;
}

const SeatSelectionPage: React.FC = () => {
  const { eventScheduleId } = useParams<{ eventScheduleId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const { t } = useTranslation();
  const { formatCurrency, currency, convertAmount } = useCurrency();
  const eventDetailsFromState = location.state as { eventTitle?: string; venueName?: string; venueAddress?: string; eventDate?: string; eventTime?: string; eventId?: string; ticketMode?: string } | null;

  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [selectedSeatDetails, setSelectedSeatDetails] = useState<any[]>([]);
  const [holdTimer, setHoldTimer] = useState<number>(0);
  const [isHolding, setIsHolding] = useState(false);
  const [eventDetails, setEventDetails] = useState<EventDetails | null>(null);
  const [isSalesClosed, setIsSalesClosed] = useState(false);
  const [venueId, setVenueId] = useState<string | undefined>(undefined);
  const [totalPrice, setTotalPrice] = useState(0);
  const [handlingFee, setHandlingFee] = useState<number>(100);
  const [loading, setLoading] = useState(false);
  const [showBookingSummary, setShowBookingSummary] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [totalDiscount, setTotalDiscount] = useState(0);
  const [discountInfoString, setDiscountInfoString] = useState<string | undefined>(undefined);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [countdownText, setCountdownText] = useState<string>('');
  const [showCountdown, setShowCountdown] = useState<boolean>(false);
  const [countdownStatus, setCountdownStatus] = useState<'urgent' | 'warning' | 'normal' | 'expired'>('normal');
  const countdownIntervalRef = React.useRef<NodeJS.Timeout | null>(null);
  const summaryRef = React.useRef<HTMLDivElement>(null);
  const seatMapRef = React.useRef<HTMLDivElement>(null);
  const summaryTouchStartY = React.useRef<number | null>(null);
  const summaryTouchCurrentY = React.useRef<number | null>(null);

  const handleSummaryTouchStart = (e: React.TouchEvent) => {
    summaryTouchStartY.current = e.touches[0].clientY;
    summaryTouchCurrentY.current = e.touches[0].clientY;
  };

  const handleSummaryTouchMove = (e: React.TouchEvent) => {
    summaryTouchCurrentY.current = e.touches[0].clientY;
  };

  const handleSummaryTouchEnd = () => {
    if (summaryTouchStartY.current !== null && summaryTouchCurrentY.current !== null) {
      const deltaY = summaryTouchCurrentY.current - summaryTouchStartY.current;
      if (deltaY > 35) {
        setIsCollapsed(true);
      } else if (deltaY < -35) {
        setIsCollapsed(false);
      }
    }
    summaryTouchStartY.current = null;
    summaryTouchCurrentY.current = null;
  };

  interface SharedAreaSelection {
    areaNumber: number;
    categoryName: string;
    ticketCount: number;
    pricePerTicket: number;
    dealProperties?: {
      dealActive?: boolean;
      dealType?: string;
      dealDiscountPercentage?: number;
      dealBuyQuantity?: number;
      dealFreeQuantity?: number;
      dealLabel?: string;
    };
  }
  const [sharedAreaSelections, setSharedAreaSelections] = useState<SharedAreaSelection[]>([]);

  const [isRedirecting, setIsRedirecting] = useState(false);
  const [redirectSummary, setRedirectSummary] = useState<{ seats: string[]; areas: string[]; total: number } | null>(null);
  const [pendingPaymentResolved, setPendingPaymentResolved] = useState(false);
  const [seatMapRefreshKey, setSeatMapRefreshKey] = useState(0);
  const isCancellingPendingRef = React.useRef(false);
  const isRestoredRef = React.useRef(false);

  const getOrCreateGuestId = (): string => {
    let guestId = localStorage.getItem('ticketer_guest_user_id');
    if (!guestId) {
      guestId = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
      });
      localStorage.setItem('ticketer_guest_user_id', guestId);
    }
    return guestId;
  };

  const handleHoldExpired = useCallback(() => {
    setIsHolding(false);
    setSelectedSeats([]);
    setPaymentModalOpen(false);
    if (eventScheduleId) {
      sessionStorage.removeItem(`ticketer_active_selection_${eventScheduleId}`);
    }
    showMessage('error', 'Your seat hold has expired. Please select seats again.');
  }, [eventScheduleId]);

  const fetchEventDetails = useCallback(async (scheduleId: string) => {
    try {
      const response = await axiosInstance.get<{
        venueId?: string;
        venueName?: string;
        venueAddress?: string;
        eventName?: string;
        scheduleDate?: string;
        startTime?: string;
        endTime?: string;
        eventId?: string;
        ticketCutoffTime?: string;
      }>(`/api/public/events/schedules/${scheduleId}`);

      if (response.data) {
        setVenueId(response.data.venueId);
        // Use API response data, fallback to navigation state
        setEventDetails({
          id: 0,
          title: response.data.eventName || eventDetailsFromState?.eventTitle || 'Event',
          venue: response.data.venueName || eventDetailsFromState?.venueName || 'Venue',
          venueAddress: response.data.venueAddress || eventDetailsFromState?.venueAddress || '',
          date: response.data.scheduleDate || eventDetailsFromState?.eventDate || '',
          time: response.data.startTime
            ? `${response.data.startTime}${response.data.endTime ? ` - ${response.data.endTime}` : ''}`
            : eventDetailsFromState?.eventTime || '',
          eventId: response.data.eventId || eventDetailsFromState?.eventId,
          ticketCutoffTime: response.data.ticketCutoffTime,
        });
        
        if (response.data.ticketCutoffTime) {
          const cutoff = new Date(response.data.ticketCutoffTime);
          if (new Date() > cutoff) {
            setIsSalesClosed(true);
            showMessage('error', 'Online ticket sales for this event have closed.');
          }
        }
        return;
      }
    } catch (error) {
      // Event schedule fetch failed silently
    }

    // Fallback to navigation state if API fails
    if (eventDetailsFromState) {
      setEventDetails({
        id: 0,
        title: eventDetailsFromState.eventTitle || 'Event',
        venue: eventDetailsFromState.venueName || 'Venue',
        venueAddress: eventDetailsFromState.venueAddress || '',
        date: eventDetailsFromState.eventDate || '',
        time: eventDetailsFromState.eventTime || '',
        eventId: eventDetailsFromState.eventId,
        ticketCutoffTime: undefined,
      });
    } else {
      setEventDetails({
        id: 0,
        title: 'Event',
        venue: 'Venue',
        venueAddress: '',
        date: '',
        time: '',
      });
    }
  }, [eventDetailsFromState]);

  useEffect(() => {
    if (eventScheduleId) {
      fetchEventDetails(eventScheduleId);
    }
  }, [eventScheduleId, fetchEventDetails]);

  // Cancel any pending booking, abandon its transaction, release its seats,
  // and refresh the seat map so released seats show as AVAILABLE immediately.
  const handleCancelRedirect = useCallback(async () => {
    if (isCancellingPendingRef.current) return;
    const pendingBookingId = localStorage.getItem('ticketer_pending_booking_id');
    if (pendingBookingId) {
      isCancellingPendingRef.current = true;
      try {
        await paymentService.cancelPayment(pendingBookingId);
        localStorage.removeItem('ticketer_pending_booking_id');
        localStorage.removeItem('mpgs_sessionId');
      } catch {
        // Kept in storage - released by the server-side sweep or the next visit
      } finally {
        isCancellingPendingRef.current = false;
      }
    }
    setRedirectSummary(null);
    setIsRedirecting(false);
    setSeatMapRefreshKey(prev => prev + 1);
  }, []);

  // If the user is back on the seat map after abandoning/cancelling a checkout
  // (browser back, closed gateway tab, "Cancel & Return"), release the pending
  // booking's seats immediately instead of waiting for the server-side sweep.
  useEffect(() => {
    const pendingBookingId = localStorage.getItem('ticketer_pending_booking_id');
    if (!pendingBookingId) {
      setPendingPaymentResolved(true);
      return;
    }
    paymentService
      .cancelPayment(pendingBookingId)
      .then(() => {
        localStorage.removeItem('ticketer_pending_booking_id');
        localStorage.removeItem('mpgs_sessionId');
      })
      // Keep the marker on failure so the next visit retries the release
      .catch(() => {})
      .finally(() => setPendingPaymentResolved(true));
  }, []);

  // Handle browser Back/Forward cache (bfcache) restoration after navigating back
  // from an external payment gateway page, where mount effects do not re-run.
  useEffect(() => {
    const handlePageShow = () => {
      if (localStorage.getItem('ticketer_pending_booking_id')) {
        handleCancelRedirect();
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, [handleCancelRedirect]);

  // Leaving the page with a pending checkout means it was abandoned (e.g. the
  // gateway lightbox was dismissed and the user navigated away) - release the
  // seats instead of leaving them as BOOKED until the server-side sweep.
  useEffect(() => {
    return () => {
      const abandonedBookingId = localStorage.getItem('ticketer_pending_booking_id');
      if (abandonedBookingId) {
        paymentService.cancelPaymentKeepAlive(abandonedBookingId);
      }
    };
  }, []);

  useEffect(() => {
    const hasSharedAreaTickets = sharedAreaSelections.reduce((sum, s) => sum + s.ticketCount, 0) > 0;
    setShowBookingSummary(selectedSeats.length > 0 || hasSharedAreaTickets);
  }, [selectedSeats, sharedAreaSelections]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      
      // Do not collapse if clicking inside the summary panel itself
      if (summaryRef.current && summaryRef.current.contains(target)) {
        return;
      }
      
      // Do not collapse if clicking inside the actual seat map container (the dark box)
      if (target instanceof Element && target.closest('.venue-seat-map-container')) {
        return;
      }

      setIsCollapsed(true);
    };

    if (showBookingSummary) document.addEventListener('mousedown', handleClickOutside);

    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showBookingSummary]);

  useEffect(() => {
    if ((selectedSeats.length > 0 || sharedAreaSelections.length > 0) && !paymentModalOpen) {
      setIsCollapsed(false);
    }
  }, [selectedSeats, sharedAreaSelections, paymentModalOpen]);

  useEffect(() => {
    if (holdTimer > 0) {
      const interval = setInterval(() => {
        setHoldTimer(prev => {
          if (prev <= 1) {
            handleHoldExpired();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      return () => clearInterval(interval);
    }
  }, [holdTimer, handleHoldExpired]);

  // Countdown timer effect - Initialize countdown when event details change
  useEffect(() => {
    if (!eventDetails || !eventDetails.date || !eventDetails.time) {
      setShowCountdown(false);
      return;
    }

    // Calculate initial countdown
    const timeRemaining = calculateTimeRemaining(eventDetails.date, eventDetails.time);

    if (timeRemaining > 0) {
      const formattedCountdown = formatCountdown(timeRemaining);
      const status = getCountdownStatus(timeRemaining);

      setCountdownText(formattedCountdown);
      setCountdownStatus(status);
      setShowCountdown(true);
    } else {
      setShowCountdown(false);
    }
  }, [eventDetails]);

  // Fetch dynamic handling fee
  useEffect(() => {
    const fetchFee = async () => {
      try {
        const feeSetting = await systemSettingService.getHandlingFee();
        if (feeSetting && feeSetting.isEnabled !== false) {
          setHandlingFee(feeSetting.handlingFee !== undefined ? feeSetting.handlingFee : 100);
        } else {
          setHandlingFee(0);
        }
      } catch {
        setHandlingFee(100);
      }
    };
    fetchFee();
  }, []);

  // Dynamic countdown timer based on ticketCutoffTime from backend schedule
  useEffect(() => {
    if (!eventDetails || !eventDetails.date || !eventDetails.time || !showCountdown) {
      return;
    }

    const interval = setInterval(() => {
      if (eventDetails.ticketCutoffTime) {
        const cutoff = new Date(eventDetails.ticketCutoffTime);
        if (new Date() > cutoff) {
          setIsSalesClosed(true);
        }
      }

      const timeRemaining = calculateTimeRemaining(eventDetails.date, eventDetails.time);

      if (timeRemaining > 0) {
        const formattedCountdown = formatCountdown(timeRemaining);
        const status = getCountdownStatus(timeRemaining);

        setCountdownText(formattedCountdown);
        setCountdownStatus(status);
      } else {
        // Countdown expired - hide it
        setShowCountdown(false);
        if (countdownIntervalRef.current) {
          clearInterval(countdownIntervalRef.current);
        }
      }
    }, 1000);

    countdownIntervalRef.current = interval;

    return () => {
      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
      }
    };
  }, [eventDetails, showCountdown]);

  const handleSeatSelect = async (seats: string[]) => {
    if (isSalesClosed) return;

    if (isHolding) {
      const deselectedSeat = selectedSeats.find(id => !seats.includes(id));
      if (deselectedSeat) {
        try {
          await venueSeatService.releaseHolds(eventScheduleId!, [deselectedSeat]);
          showMessage('success', `Released seat ${deselectedSeat}`);
        } catch {
          showMessage('error', `Failed to release seat ${deselectedSeat}`);
          return;
        }
      }

      if (seats.length === 0) {
        setIsHolding(false);
        setHoldTimer(0);
      }
    }

    setSelectedSeats(seats);
    await calculateTotalPrice(seats);
  };

  const handleRemoveSeat = (seatIdToRemove: string) => {
    const updatedSeats = selectedSeats.filter(id => id !== seatIdToRemove);
    handleSeatSelect(updatedSeats);
  };

  const handleSharedAreaSelect = (
    areaNumber: number,
    count: number,
    pricePerTicket: number,
    categoryName: string,
    dealProperties?: any
  ) => {
    if (isSalesClosed) return;
    setSharedAreaSelections(prev => {
      const existingIndex = prev.findIndex(s => s.areaNumber === areaNumber);

      if (count === 0) return prev.filter(s => s.areaNumber !== areaNumber);

      const newSelection: SharedAreaSelection = { areaNumber, categoryName, ticketCount: count, pricePerTicket, dealProperties };

      if (existingIndex >= 0) {
        const newSelections = [...prev];
        newSelections[existingIndex] = newSelection;
        return newSelections;
      }
      return [...prev, newSelection];
    });
  };

  const calculateTotalPrice = useCallback(async (seatIds: string[]) => {
    try {
      const response = await venueSeatService.getSeatAvailability(eventScheduleId!);
      const selectedDetails = seatIds.map(seatId => response.seats.find(s => s.seatId === seatId)).filter(Boolean);
      setSelectedSeatDetails(selectedDetails);
    } catch (error) {
    }
  }, [eventScheduleId]);

  // Restore seat booking on page refresh or after login/register redirect
  useEffect(() => {
    if (!eventScheduleId || authLoading || isRestoredRef.current) return;
    isRestoredRef.current = true;

    // Seats that were sold (or otherwise became unselectable) must not be restored
    const keepSelectableSeats = async (seatIds: string[]): Promise<string[]> => {
      if (!seatIds || seatIds.length === 0) return [];
      try {
        const response = await venueSeatService.getSeatAvailability(eventScheduleId);
        const selectable = new Set(
          response.seats
            .filter(seat => seat.status === 'AVAILABLE' || seat.status === 'HELD')
            .map(seat => seat.seatId)
        );
        return seatIds.filter(id => selectable.has(id));
      } catch {
        return seatIds;
      }
    };

    const restoreSelection = async () => {
      // 1. Check if returning from login modal redirect
      const pendingSeatBookingStr = sessionStorage.getItem('pendingSeatBooking');
      if (pendingSeatBookingStr && isAuthenticated()) {
        try {
          const pendingData = JSON.parse(pendingSeatBookingStr);
          if (pendingData.eventScheduleId === eventScheduleId) {
            const pendingAreas = pendingData.sharedAreaSelections || [];
            const validSeats = await keepSelectableSeats(pendingData.selectedSeats || []);
            if (validSeats.length > 0) {
              setSelectedSeats(validSeats);
              calculateTotalPrice(validSeats);
            }
            if (pendingAreas.length > 0) {
              setSharedAreaSelections(pendingAreas);
            }
            if (pendingData.autoOpenPaymentModal && (validSeats.length > 0 || pendingAreas.length > 0)) {
              setPaymentModalOpen(true);
              setIsCollapsed(true);
            }
            sessionStorage.removeItem('pendingSeatBooking');
            return;
          }
        } catch (error) {
          sessionStorage.removeItem('pendingSeatBooking');
        }
      }

      // 2. Otherwise restore from active session selection (e.g. browser refresh F5)
      const savedActiveStr = sessionStorage.getItem(`ticketer_active_selection_${eventScheduleId}`);
      if (savedActiveStr) {
        try {
          const saved = JSON.parse(savedActiveStr);
          if (saved.eventScheduleId === eventScheduleId) {
            const savedAreas = saved.sharedAreaSelections || [];
            const validSeats = await keepSelectableSeats(saved.selectedSeats || []);
            if (validSeats.length > 0) {
              setSelectedSeats(validSeats);
              calculateTotalPrice(validSeats);
            }
            if (savedAreas.length > 0) {
              setSharedAreaSelections(savedAreas);
            }

            let stillHolding = false;
            let remainingTimer = 0;
            if (saved.isHolding && saved.holdExpiresAt && validSeats.length > 0) {
              const remainingSec = Math.floor((saved.holdExpiresAt - Date.now()) / 1000);
              if (remainingSec > 0) {
                stillHolding = true;
                remainingTimer = remainingSec;
              }
            }
            if (stillHolding) {
              setIsHolding(true);
              setHoldTimer(remainingTimer);
            }
            if (saved.paymentModalOpen && (validSeats.length > 0 || savedAreas.length > 0)) {
              setPaymentModalOpen(true);
              setIsCollapsed(true);
            }

            // Nothing could be restored (e.g. seats already sold after payment) - drop the stale entry
            if (validSeats.length === 0 && savedAreas.length === 0) {
              sessionStorage.removeItem(`ticketer_active_selection_${eventScheduleId}`);
            }
          }
        } catch (err) {
          console.warn('Could not restore active seat selection from session storage:', err);
        }
      }
    };

    restoreSelection();
  }, [eventScheduleId, authLoading, isAuthenticated, calculateTotalPrice]);

  // Persist seat selection and checkout modal state to sessionStorage
  useEffect(() => {
    if (!eventScheduleId || !isRestoredRef.current) return;
    if (selectedSeats.length > 0 || sharedAreaSelections.length > 0) {
      const dataToSave = {
        eventScheduleId,
        selectedSeats,
        sharedAreaSelections,
        isHolding,
        holdExpiresAt: isHolding && holdTimer > 0 ? Date.now() + holdTimer * 1000 : undefined,
        paymentModalOpen,
        timestamp: Date.now(),
      };
      sessionStorage.setItem(`ticketer_active_selection_${eventScheduleId}`, JSON.stringify(dataToSave));
    } else {
      sessionStorage.removeItem(`ticketer_active_selection_${eventScheduleId}`);
    }
  }, [eventScheduleId, selectedSeats, sharedAreaSelections, isHolding, holdTimer, paymentModalOpen]);

  useEffect(() => {
    let newTotal = 0;
    let newTotalDiscount = 0;
    const dealDescriptions = new Set<string>();

    // Group selected seats by category using a Map to prevent CWE-94 Prototype Pollution
    const seatsByCategory = new Map<string, any[]>();
    selectedSeatDetails.forEach(seat => {
      if (!seat) return;
      const catName = seat.categoryName;
      if (!seatsByCategory.has(catName)) {
        seatsByCategory.set(catName, []);
      }
      seatsByCategory.get(catName)!.push(seat);
    });

    // Calculate seats
    Array.from(seatsByCategory.values()).forEach(categorySeats => {
      const count = categorySeats.length;
      if (count === 0) return;
      const sample = categorySeats[0];
      let basePrice = sample.currentPrice || 0;
      if (eventDetailsFromState?.ticketMode === 'early_bird' && sample.earlyBirdPrice) {
        basePrice = sample.earlyBirdPrice;
      }

      if (sample.dealActive) {
        if (sample.dealType === 'PERCENTAGE_DISCOUNT' && sample.dealDiscountPercentage) {
          const discountPerTicket = basePrice * (sample.dealDiscountPercentage / 100);
          newTotalDiscount += discountPerTicket * count;
          newTotal += (basePrice - discountPerTicket) * count;
          dealDescriptions.add(sample.dealLabel || `${sample.dealDiscountPercentage}% Off`);
        } else if (sample.dealType === 'BUY_X_GET_Y_FREE' && sample.dealBuyQuantity && sample.dealFreeQuantity) {
          const groupSize = sample.dealBuyQuantity + sample.dealFreeQuantity;
          const freeItems = Math.floor(count / groupSize) * sample.dealFreeQuantity;
          newTotalDiscount += basePrice * freeItems;
          const payableItems = count - freeItems;
          newTotal += basePrice * payableItems;
          dealDescriptions.add(sample.dealLabel || `Buy ${sample.dealBuyQuantity} Get ${sample.dealFreeQuantity} Free`);
        } else {
          newTotal += basePrice * count;
        }
      } else {
        newTotal += basePrice * count;
      }
    });

    // Calculate shared areas
    sharedAreaSelections.forEach(selection => {
      const count = selection.ticketCount;
      const basePrice = selection.pricePerTicket;
      const deal = selection.dealProperties;

      if (deal?.dealActive) {
        if (deal.dealType === 'PERCENTAGE_DISCOUNT' && deal.dealDiscountPercentage) {
          const discountPerTicket = basePrice * (deal.dealDiscountPercentage / 100);
          newTotalDiscount += discountPerTicket * count;
          newTotal += (basePrice - discountPerTicket) * count;
          dealDescriptions.add(deal.dealLabel || `${deal.dealDiscountPercentage}% Off`);
        } else if (deal.dealType === 'BUY_X_GET_Y_FREE' && deal.dealBuyQuantity && deal.dealFreeQuantity) {
          const groupSize = deal.dealBuyQuantity + deal.dealFreeQuantity;
          const freeItems = Math.floor(count / groupSize) * deal.dealFreeQuantity;
          newTotalDiscount += basePrice * freeItems;
          const payableItems = count - freeItems;
          newTotal += basePrice * payableItems;
          dealDescriptions.add(deal.dealLabel || `Buy ${deal.dealBuyQuantity} Get ${deal.dealFreeQuantity} Free`);
        } else {
          newTotal += basePrice * count;
        }
      } else {
        newTotal += basePrice * count;
      }
    });

    setTotalPrice(newTotal);
    setTotalDiscount(newTotalDiscount);
    setDiscountInfoString(dealDescriptions.size > 0 ? Array.from(dealDescriptions).join(', ') : undefined);
  }, [sharedAreaSelections, selectedSeatDetails, eventDetailsFromState?.ticketMode]);

  const handleHoldSeats = async () => {
    if (isSalesClosed) return;
    if (selectedSeats.length === 0) {
      showMessage('error', 'Please select at least one seat');
      return;
    }

    setLoading(true);
    try {
      const userId = user?.id || getOrCreateGuestId();
      const response = await venueSeatService.holdSeats({
        eventScheduleId: eventScheduleId!,
        seatIds: selectedSeats,
        userId,
      });

      if (response.success) {
        setIsHolding(true);
        setHoldTimer(response.expiresIn || 300);
        showMessage('success', 'Seats held successfully! Complete booking within 5 minutes.');
      } else {
        showMessage('error', response.message);
      }
    } catch (error: any) {
      showMessage('error', error.response?.data?.message || 'Failed to hold seats. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleReleaseSeats = async () => {
    try {
      await venueSeatService.releaseHolds(eventScheduleId!, selectedSeats);
      setSelectedSeats([]);
      setIsHolding(false);
      setHoldTimer(0);
      setPaymentModalOpen(false);
      if (eventScheduleId) {
        sessionStorage.removeItem(`ticketer_active_selection_${eventScheduleId}`);
      }
      showMessage('success', 'Seats released');
    } catch {
      showMessage('error', 'Failed to release seats');
    }
  };

  const handleProceedToPayment = async () => {
    if (!isAuthenticated()) {
      setLoginModalOpen(true);
      return;
    }

    // Auto-hold selected seats if not already held so backend locks them while user is on checkout modal
    if (selectedSeats.length > 0 && !isHolding) {
      try {
        const userId = user?.id || getOrCreateGuestId();
        const response = await venueSeatService.holdSeats({
          eventScheduleId: eventScheduleId!,
          seatIds: selectedSeats,
          userId,
        });
        if (response.success) {
          setIsHolding(true);
          setHoldTimer(response.expiresIn || 300);
        }
      } catch (err) {
        console.warn('Auto-hold on checkout open:', err);
      }
    }

    setPaymentModalOpen(true);
    setIsCollapsed(true);
  };
  const handleClosePaymentModal = () => setPaymentModalOpen(false);

  const handleConfirmBooking = async (paymentData: any) => {
    const { paymentMethod, customerInfo, acceptTerms, promoCode, promoDiscountAmount } = paymentData;

    if (!paymentMethod) return showMessage('error', 'Please select a payment method');
    if (!acceptTerms) return showMessage('error', 'Please accept terms and conditions');
    if (!customerInfo.firstName || !customerInfo.lastName || !customerInfo.phone || !customerInfo.email || !customerInfo.nic) {
      return showMessage('error', 'Please fill all required fields including NIC/Passport');
    }

    // Guard: eventId must be loaded before proceeding
    const resolvedEventId = eventDetails?.eventId || eventDetails?.id;
    if (!resolvedEventId) {
      return showMessage('error', 'Event details are still loading. Please wait a moment and try again.');
    }

    const promoDiscount = promoDiscountAmount || 0;
    const finalAmount = Math.max(0, totalPrice - promoDiscount + handlingFee);

    setLoading(true);

    try {
      const returnUrl = `${window.location.origin}/booking/payment-success`;
      const cancelUrl = `${window.location.origin}/booking/payment-cancel`;

      const paymentRequest: InitiatePaymentRequest = {
        eventId: String(resolvedEventId),
        scheduleId: eventScheduleId || '',
        seatIds: selectedSeatDetails.map(seat => seat.seatId).filter((id: string) => id),
        sharedAreaTickets: sharedAreaSelections.map(selection => ({
          categoryId: undefined,
          categoryName: selection.categoryName,
          sharedAreaNumber: selection.areaNumber,
          ticketCount: selection.ticketCount,
          pricePerTicket: convertAmount(selection.pricePerTicket),
        })),
        totalAmount: convertAmount(finalAmount),
        amountInLkr: finalAmount,
        discountAmount: convertAmount((totalDiscount || 0) + promoDiscount),
        discountInfo: promoCode ? (discountInfoString ? `${discountInfoString}, Promo: ${promoCode}` : `Promo: ${promoCode}`) : discountInfoString,
        promoCode: promoCode || undefined,
        promoDiscountAmount: promoDiscount > 0 ? convertAmount(promoDiscount) : undefined,
        currency: currency,
        customerInfo: {
          firstName: customerInfo.firstName,
          lastName: customerInfo.lastName,
          email: customerInfo.email,
          phone: customerInfo.phone,
          nic: customerInfo.nic,
        },
        requestSeparateTickets: Boolean(paymentData.requestSeparateTickets),
        returnUrl,
        cancelUrl,
      };

      const sessionResponse = await paymentService.initiatePayment(paymentRequest);

      // store sessionId so return page can verify
      localStorage.setItem('mpgs_sessionId', sessionResponse.sessionId);
      // remember the pending booking so an abandoned/cancelled checkout can
      // release its seats as soon as the user lands back on the site
      localStorage.setItem('ticketer_pending_booking_id', sessionResponse.bookingId);

      // Snapshot what is about to be cleared so the redirect view still shows
      // the real seats and total while the gateway loads.
      setRedirectSummary({
        seats: [...selectedSeats],
        areas: sharedAreaSelections.map(s => `${s.categoryName} (x${s.ticketCount})`),
        total: finalAmount,
      });
      setIsRedirecting(true);
      await paymentService.loadMPGSScript(sessionResponse.checkoutScriptUrl);

      setPaymentModalOpen(false);
      // Clear local selection so the persistence effect cannot re-save it after we
      // hand the seats over to the payment gateway (otherwise the summary reappears
      // when the user navigates back to this page).
      setIsHolding(false);
      setHoldTimer(0);
      setSelectedSeats([]);
      setSharedAreaSelections([]);
      setSelectedSeatDetails([]);
      if (eventScheduleId) {
        sessionStorage.removeItem(`ticketer_active_selection_${eventScheduleId}`);
      }
      sessionStorage.removeItem('ticketer_checkout_customer_info');
      paymentService.startCheckout(sessionResponse, {
        onCancel: handleCancelRedirect,
        onError: handleCancelRedirect,
      });

    } catch (error: any) {
      const detail = error.response?.data?.details || error.response?.data?.message || error.message || 'Failed to initiate payment. Please try again.';
      showMessage('error', `Payment initiation failed: ${detail}`);
    } finally {
      setLoading(false);
    }
  };

  const showMessage = (type: 'success' | 'error', text: string) => {
    if (type === 'error') {
      toast.error(text);
    } else {
      toast.success(text);
    }
  };

  if (!eventDetails) {
    return (
      <Box sx={{ backgroundColor: '#242a33', minHeight: '100vh' }}>
        <PublicNavbar />
        <Container maxWidth="xl" sx={{ pt: { xs: 9, md: 16 }, pb: { xs: 2, md: 6 }, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <CircularProgress sx={{ color: '#ff1955' }} />
        </Container>
      </Box>
    );
  }

  return (
    <Box sx={{ backgroundColor: '#242a33', minHeight: '100vh' }}>
      <PublicNavbar />
      <Container maxWidth="xl" sx={{ pt: { xs: 7, md: 8.5 }, pb: { xs: 2, md: 6 }, px: { xs: 1.5, md: 3 } }}>
        <div className="seat-selection-page">
      {isRedirecting ? (
        <div className="payment-redirection-view">
          <div className="redirection-content">
            <div className="secure-badge">
              <span className="lock-icon"></span>
              {t('secureCheckout', 'SECURE CHECKOUT')}
            </div>
            <h1>{t('initializingSecurePayment', 'Initializing Secure Payment')}</h1>
            <p>{t('doNotRefresh', 'Please do not refresh the page or click the back button.')}</p>
            <div className="loading-container">
              <div className="loading-text">{t('connectingToPayment', 'Connecting to Payment Gateway...')}</div>
            </div>
            <div className="order-summary-mini">
              <div className="summary-item">
                <span>{t('eventLabel', 'Event:')}</span>
                <strong>{eventDetails.title}</strong>
              </div>
              {eventDetails.date && eventDetails.time && (
                <div className="summary-item">
                  <span>{t('timeSlotLabel', 'Time Slot:')}</span>
                  <strong>{eventDetails.date} • {eventDetails.time}</strong>
                </div>
              )}
              {redirectSummary && redirectSummary.seats.length > 0 && (
                <div className="summary-item">
                  <span>{t('selectedSeatsLabel', 'Selected Seats:')}</span>
                  <strong>{redirectSummary.seats.join(', ')}</strong>
                </div>
              )}
              {redirectSummary && redirectSummary.areas.length > 0 && (
                <div className="summary-item">
                  <span>{t('ticketsLabel', 'Tickets:')}</span>
                  <strong>{redirectSummary.areas.join(', ')}</strong>
                </div>
              )}
              <div className="summary-item">
                <span>{t('totalAmountLabel', 'Total Amount:')}</span>
                <strong>{formatCurrency(redirectSummary?.total ?? totalPrice + handlingFee)}</strong>
              </div>
            </div>
            <button 
              className="redirection-back-btn" 
              onClick={handleCancelRedirect}
            >
              {t('cancelReturn', 'Cancel & Return')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Centered Event Title Moved Up */}
          {eventDetails.title && (
            <Typography
              variant="h4"
              component="h1"
              sx={{
                textAlign: 'center',
                fontFamily: 'Raleway, sans-serif',
                fontWeight: 800,
                color: '#ffffff',
                fontSize: { xs: '1.25rem', sm: '1.65rem', md: '2.1rem' },
                letterSpacing: '0.5px',
                mt: { xs: 0.2, md: 0.4 },
                mb: { xs: 1.5, md: 2.2 },
                textShadow: '0 2px 10px rgba(0, 0, 0, 0.5)',
              }}
            >
              {eventDetails.title}
            </Typography>
          )}

          {/* Single-Line Event Details Strip */}
          <Box
            sx={{
              display: 'flex',
              alignItems: { xs: 'flex-start', md: 'center' },
              justifyContent: 'space-between',
              flexDirection: { xs: 'column', sm: 'row' },
              backgroundColor: '#1b222c',
              border: '1px solid rgba(255, 25, 85, 0.25)',
              borderRadius: { xs: '8px', md: '12px' },
              px: { xs: 1, md: 3 },
              py: { xs: 0.6, md: 1.2 },
              mb: { xs: 1, md: 3 },
              gap: { xs: 0.6, sm: 0 },
              boxShadow: '0 4px 20px rgba(0, 0, 0, 0.4)',
              backdropFilter: 'blur(12px)',
              width: { xs: '100%', md: '85%' },
              maxWidth: '1100px',
              mx: 'auto',
            }}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: { xs: 1, md: 3 },
                flexWrap: 'wrap',
                flex: 1,
              }}
            >
              {/* Back Arrow Button */}
              <IconButton
                onClick={() => {
                  const targetEventId = eventDetails?.eventId || eventDetailsFromState?.eventId;
                  if (targetEventId) {
                    navigate(`/event/${targetEventId}`, {
                      state: {
                        selectedShowtime: eventScheduleId,
                        ticketMode: eventDetailsFromState?.ticketMode
                      }
                    });
                  } else {
                    navigate(-1);
                  }
                }}
                size="small"
                sx={{
                  color: '#ffffff',
                  backgroundColor: 'rgba(255, 255, 255, 0.08)',
                  p: { xs: 0.5, md: 0.8 },
                  '&:hover': {
                    backgroundColor: '#ff1955',
                    color: '#ffffff',
                    transform: 'translateX(-2px)',
                  },
                  transition: 'all 0.2s ease',
                }}
                title="Back to Event"
              >
                <ArrowBackIcon fontSize="small" />
              </IconButton>

              {/* Date & Time */}
              {(eventDetails.date || eventDetails.time) && (
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.5,
                    color: 'rgba(255, 255, 255, 0.85)',
                    fontSize: { xs: '0.78rem', md: '0.875rem' },
                    fontFamily: 'Raleway, sans-serif',
                    fontWeight: 500,
                  }}
                >
                  <EventIcon sx={{ fontSize: { xs: 15, md: 18 }, color: '#ff1955' }} />
                  <span>
                    {eventDetails.date}
                    {eventDetails.date && eventDetails.time ? ' • ' : ''}
                    {formatTimeString(eventDetails.time)}
                  </span>
                </Box>
              )}

              {/* Venue */}
              {eventDetails.venue && (
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.5,
                    color: 'rgba(255, 255, 255, 0.85)',
                    fontSize: { xs: '0.78rem', md: '0.875rem' },
                    fontFamily: 'Raleway, sans-serif',
                    fontWeight: 500,
                  }}
                >
                  <LocationOnIcon sx={{ fontSize: { xs: 15, md: 18 }, color: '#ff1955' }} />
                  <span>{eventDetails.venue}</span>
                </Box>
              )}
            </Box>

            {/* Countdown Badge on the Far Right */}
            {showCountdown && countdownText && (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.8,
                  px: { xs: 1.2, md: 2 },
                  py: { xs: 0.3, md: 0.5 },
                  borderRadius: '20px',
                  backgroundColor:
                    countdownStatus === 'urgent'
                      ? 'rgba(244, 67, 54, 0.15)'
                      : countdownStatus === 'warning'
                      ? 'rgba(255, 193, 7, 0.15)'
                      : 'rgba(76, 175, 80, 0.15)',
                  border:
                    countdownStatus === 'urgent'
                      ? '1px solid rgba(244, 67, 54, 0.4)'
                      : countdownStatus === 'warning'
                      ? '1px solid rgba(255, 193, 7, 0.4)'
                      : '1px solid rgba(76, 175, 80, 0.4)',
                  whiteSpace: 'nowrap',
                  mt: { xs: 0.5, sm: 0 },
                }}
              >
                <Typography
                  variant="caption"
                  sx={{
                    fontFamily: 'Raleway, sans-serif',
                    fontWeight: 800,
                    color: 'rgba(255, 255, 255, 0.6)',
                    letterSpacing: '0.5px',
                    fontSize: { xs: '0.6rem', md: '0.65rem' },
                  }}
                >
                  STARTS IN:
                </Typography>
                <Typography
                  variant="body2"
                  sx={{
                    fontFamily: 'Raleway, sans-serif',
                    fontWeight: 800,
                    fontSize: { xs: '0.78rem', md: '0.85rem' },
                    color:
                      countdownStatus === 'urgent'
                        ? '#ef5350'
                        : countdownStatus === 'warning'
                        ? '#ffb74d'
                        : '#66bb6a',
                  }}
                >
                  {countdownText}
                </Typography>
              </Box>
            )}

            {isSalesClosed && (
              <Chip
                label="Sales Closed"
                color="error"
                size="small"
                sx={{ fontWeight: 700, fontFamily: 'Raleway, sans-serif' }}
              />
            )}
          </Box>

      <div className="seat-map-section" ref={seatMapRef}>
        {pendingPaymentResolved ? (
          <VenueSeatMap
            key={seatMapRefreshKey}
            venueId={venueId}
            eventScheduleId={eventScheduleId!}
            onSeatSelect={handleSeatSelect}
            onSharedAreaSelect={handleSharedAreaSelect}
            selectedSeats={selectedSeats}
            bookedSeats={[]}
            isHolding={isHolding}
            ticketMode={eventDetailsFromState?.ticketMode}
            isSalesClosed={isSalesClosed}
          />
        ) : (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}>
            <CircularProgress sx={{ color: '#ff1955' }} />
          </Box>
        )}
      </div>

      {!paymentModalOpen && showBookingSummary && (selectedSeats.length > 0 || sharedAreaSelections.length > 0) && (
        <>
          {isCollapsed && (
            <button 
              className="floating-summary-btn floating-cart-btn"
              onClick={() => setIsCollapsed(false)}
              title={t('viewSummary', 'View Summary')}
            >
              <ShoppingCartIcon sx={{ fontSize: 24, color: '#ffffff' }} />
              <div className="badge">{selectedSeats.length + sharedAreaSelections.length}</div>
            </button>
          )}
          
          <div 
            className={`booking-summary ${isCollapsed ? 'collapsed' : ''}`} 
            ref={summaryRef}
            onTouchStart={handleSummaryTouchStart}
            onTouchMove={handleSummaryTouchMove}
            onTouchEnd={handleSummaryTouchEnd}
          >
            <div className="summary-content">
              <div 
                className="swipe-handle-bar"
                onTouchStart={handleSummaryTouchStart}
                onTouchMove={handleSummaryTouchMove}
                onTouchEnd={handleSummaryTouchEnd}
              >
                <div className="swipe-handle-pill" />
              </div>
              <div 
                className="summary-header"
                onTouchStart={handleSummaryTouchStart}
                onTouchMove={handleSummaryTouchMove}
                onTouchEnd={handleSummaryTouchEnd}
              >
                <h3>
                  {t('bookingSummary', 'Booking Summary')}
                  {eventDetailsFromState?.ticketMode === 'early_bird' && (
                    <span style={{ marginLeft: '8px', fontSize: '10px', fontWeight: 800, backgroundColor: 'rgba(255, 25, 85, 0.2)', color: '#ff4d79', border: '1px solid rgba(255, 25, 85, 0.4)', padding: '2px 8px', borderRadius: '12px', verticalAlign: 'middle', letterSpacing: '0.5px' }}>
                      EARLY BIRD
                    </span>
                  )}
                </h3>
                <button 
                  className="close-panel-btn"
                  onClick={(e) => { e.stopPropagation(); setIsCollapsed(true); }}
                  style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '24px', cursor: 'pointer', padding: '0 8px' }}
                >
                  ×
                </button>
              </div>

            {!isCollapsed && (
              <>
                <div className="summary-details">
                  {selectedSeats.length > 0 && (
                    <>
                      <div className="summary-row">
                        <span>{t('selectedSeatsLabelSummary', 'Selected Seats:')}</span>
                        <strong>{selectedSeats.length}</strong>
                      </div>
                      <div className="summary-row" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                        <span style={{ marginBottom: '8px' }}>{t('seatIdsLabel', 'Seat IDs:')}</span>
                        <div className="seat-badges">
                          {selectedSeats.map(seatId => (
                            <span 
                              key={seatId} 
                              className="seat-badge clickable"
                              onClick={() => handleRemoveSeat(seatId)}
                              title={t('clickToRemove', 'Click to remove')}
                            >
                              {seatId} <span className="remove-icon">×</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  {sharedAreaSelections.length > 0 && sharedAreaSelections.map((selection) => (
                    <React.Fragment key={`shared-area-${selection.areaNumber}`}>
                      <div className="summary-row">
                        <span>{selection.categoryName}:</span>
                        <strong>{selection.ticketCount} {selection.ticketCount > 1 ? t('ticketsPlural', 'tickets') : t('ticketSingular', 'ticket')}</strong>
                      </div>
                      <div className="summary-row">
                        <span>{t('priceLabel', 'Price')} ({selection.categoryName}):</span>
                        <strong>{formatCurrency(selection.ticketCount * selection.pricePerTicket)}</strong>
                      </div>
                    </React.Fragment>
                  ))}

                  {totalDiscount > 0 && (
                    <>
                      <div className="summary-row">
                        <span style={{ color: '#aaa' }}>{t('subtotalLabel', 'Subtotal:')}</span>
                        <strong style={{ color: '#aaa' }}>{formatCurrency(totalPrice + totalDiscount)}</strong>
                      </div>
                      <div className="summary-row" style={{ color: '#4caf50' }}>
                        <span>{discountInfoString ? `Discount (${discountInfoString}):` : t('discountLabel', 'Discount:')}</span>
                        <strong>-{formatCurrency(totalDiscount)}</strong>
                      </div>
                      <hr style={{ borderColor: 'rgba(255,255,255,0.1)', margin: '10px 0' }} />
                    </>
                  )}
                  <div className="summary-row total">
                    <span>{t('totalPriceLabel', 'Total Price:')}</span>
                    <strong>{formatCurrency(totalPrice)}</strong>
                  </div>
                </div>

                <div className="summary-actions">
                  {!isHolding ? (
                    <>
                      <button onClick={handleHoldSeats} className="btn btn-primary" disabled={loading || selectedSeats.length === 0 || isSalesClosed}>
                        {loading ? t('processing', 'Processing...') : t('holdSeats', 'Hold Seats (5 min)')}
                      </button>
                      <button onClick={handleProceedToPayment} className="btn btn-success" disabled={(selectedSeats.length === 0 && sharedAreaSelections.length === 0) || isSalesClosed}>
                        {t('proceedToPayment', 'Proceed to Payment')}
                      </button>
                      <button onClick={() => { setSelectedSeats([]); setSharedAreaSelections([]); setTotalPrice(0); }} className="btn btn-secondary">
                        {t('clearSelection', 'Clear Selection')}
                      </button>
                    </>
                  ) : (
                    <>
                      <div style={{ display: 'flex', alignItems: 'center', marginRight: 'auto', fontWeight: 'bold', color: holdTimer < 60 ? '#d32f2f' : '#f57c00' }}>
                        {t('timeRemaining', 'Time Remaining:')} {Math.floor(holdTimer / 60)}:{(holdTimer % 60).toString().padStart(2, '0')}
                      </div>
                      <button onClick={handleProceedToPayment} className="btn btn-success" disabled={loading}>
                        {t('proceedToPayment', 'Proceed to Payment')}
                      </button>
                      <button onClick={handleReleaseSeats} className="btn btn-danger" disabled={loading}>
                        {t('releaseSeats', 'Release Seats')}
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        </>
      )}

      <CheckoutModal
        isOpen={paymentModalOpen}
        onClose={handleClosePaymentModal}
        loading={loading}
        onConfirmBooking={handleConfirmBooking}
        eventId={eventDetails?.eventId ? String(eventDetails.eventId) : (eventDetails as any)?.id ? String((eventDetails as any).id) : eventDetailsFromState?.eventId ? String(eventDetailsFromState.eventId) : undefined}
        eventDetails={eventDetails}
        selectedSeatDetails={selectedSeatDetails}
        selectedSeats={selectedSeats}
        sharedAreaSelections={sharedAreaSelections}
        totalPrice={totalPrice}
        totalDiscount={totalDiscount}
        discountInfoString={discountInfoString}
        handlingFee={handlingFee}
        ticketMode={eventDetailsFromState?.ticketMode}
      />

      {/* Sign In Required Modal */}
      <Dialog
        open={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
        maxWidth="xs"
        fullWidth
        PaperProps={{
          sx: {
            borderRadius: 3,
            p: 1.5,
            textAlign: 'center'
          },
        }}
      >
        <DialogTitle sx={{ fontFamily: 'Raleway, sans-serif', fontWeight: 800, color: '#ff1955', fontSize: '1.25rem' }}>
          Sign In Required
        </DialogTitle>
        <DialogContent>
          <Typography variant="body1" sx={{ fontFamily: 'Raleway, sans-serif', color: '#4a5568', mt: 0.5 }}>
            Please sign in to your account before proceeding to ticket booking and payment.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'center', flexWrap: 'wrap', gap: 1.5, pb: 2, px: 2 }}>
          <Button
            variant="outlined"
            onClick={() => setLoginModalOpen(false)}
            sx={{
              borderRadius: '25px',
              px: 2.5,
              fontFamily: 'Raleway, sans-serif',
              fontWeight: 600,
              color: '#4a5568',
              borderColor: '#cbd5e0',
              textTransform: 'none',
              '&:hover': { borderColor: '#a0aec0', backgroundColor: '#f7fafc' },
            }}
          >
            Cancel
          </Button>
          <Button
            variant="outlined"
            onClick={() => {
              const pendingData = {
                eventScheduleId,
                selectedSeats,
                sharedAreaSelections,
                autoOpenPaymentModal: true,
              };
              sessionStorage.setItem('pendingSeatBooking', JSON.stringify(pendingData));
              navigate('/register', {
                state: {
                  from: `/seat-selection/${eventScheduleId}`,
                  returnMessage: 'Create an account to continue with your booking',
                },
              });
            }}
            sx={{
              borderRadius: '25px',
              px: 2.5,
              fontFamily: 'Raleway, sans-serif',
              fontWeight: 700,
              color: '#ff1955',
              borderColor: '#ff1955',
              textTransform: 'none',
              '&:hover': { borderColor: '#e01545', backgroundColor: 'rgba(255, 25, 85, 0.06)' },
            }}
          >
            Create Account
          </Button>
          <Button
            variant="contained"
            onClick={() => {
              const pendingData = {
                eventScheduleId,
                selectedSeats,
                sharedAreaSelections,
                autoOpenPaymentModal: true,
              };
              sessionStorage.setItem('pendingSeatBooking', JSON.stringify(pendingData));
              navigate('/login', {
                state: {
                  from: `/seat-selection/${eventScheduleId}`,
                  returnMessage: 'Please sign in to continue with your booking',
                },
              });
            }}
            sx={{
              backgroundColor: '#ff1955',
              color: '#ffffff',
              borderRadius: '25px',
              px: 3,
              fontFamily: 'Raleway, sans-serif',
              fontWeight: 700,
              textTransform: 'none',
              boxShadow: '0 4px 14px rgba(255, 25, 85, 0.4)',
              '&:hover': { backgroundColor: '#e01545' },
            }}
          >
            Sign In
          </Button>
        </DialogActions>
      </Dialog>

      {/* (Terms dialog unchanged) */}
        </>
      )}
        </div>
      </Container>
    </Box>
  );
};

export default SeatSelectionPage;
