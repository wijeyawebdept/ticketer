import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Box,
  Typography,
  Paper,
  Grid,
  CircularProgress,
  Chip,
  IconButton,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Button,
  InputAdornment,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  Collapse,
  Checkbox,
  Tooltip,
  Alert,
  Card,
  CardContent,
  Divider,
} from '@mui/material';
import {
  Refresh as RefreshIcon,
  Search as SearchIcon,
  FilterAlt as FilterIcon,
  Undo as RefundIcon,
  FileDownload as DownloadIcon,
  KeyboardArrowDown as KeyboardArrowDownIcon,
  KeyboardArrowUp as KeyboardArrowUpIcon,
  QrCode2 as QrCodeIcon,
  CheckCircle as CheckCircleIcon,
  RadioButtonUnchecked as PendingCheckInIcon,
  Close as CloseIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  PanToolAlt as DragIcon,
  CreditCard as CreditCardIcon,
} from '@mui/icons-material';
import { BookingService, paymentService } from '../../services';
import { Booking, BookingSeatInfo, BookingStatus } from '../../types';
import { toast } from 'react-toastify';
import { exportToExcel, exportToCSV } from '../../utils/exportUtils';
import { downloadLabeledTicketQrImage } from '../../utils/receiptImageGenerator';

const SRI_LANKA_TIME_ZONE = 'Asia/Colombo';

interface QrPreviewState {
  qrBase64: string;
  ticketCode: string;
  seatLabel: string;
  section?: string;
  bookingReference: string;
  eventName: string;
  eventDate?: string;
  eventTime?: string;
  venueName?: string;
  issuedAt?: string;
  customerName: string;
  passIndex?: number;
  totalPasses?: number;
}

const Bookings: React.FC = () => {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [totalBookings, setTotalBookings] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [page, setPage] = useState<number>(0);
  const [rowsPerPage, setRowsPerPage] = useState<number>(25);
  const [selectedBookingIds, setSelectedBookingIds] = useState<string[]>([]);
  const [isBulkDeleteDialogOpen, setIsBulkDeleteDialogOpen] = useState<boolean>(false);

  // Collapsible QR ticket rows state
  const [expandedBookingIds, setExpandedBookingIds] = useState<Record<string, boolean>>({});
  const [ticketDetailsCache, setTicketDetailsCache] = useState<Record<string, Booking>>({});
  const [loadingTicketsMap, setLoadingTicketsMap] = useState<Record<string, boolean>>({});
  const [ticketErrorsMap, setTicketErrorsMap] = useState<Record<string, string>>({});
  const [qrPreview, setQrPreview] = useState<QrPreviewState | null>(null);

  // Measure visible TableContainer width so expanded QR panels fit the viewport
  // without forcing the user to scroll to the bottom scrollbar of the wide table.
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [tableContainerWidth, setTableContainerWidth] = useState<number>(0);

  // Per-booking mouse-drag horizontal scrolling refs for the QR strip
  const qrStripRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [draggingBookingId, setDraggingBookingId] = useState<string | null>(null);
  const dragStateRef = useRef<{
    bookingId: string | null;
    startX: number;
    scrollLeft: number;
    didDrag: boolean;
  }>({ bookingId: null, startX: 0, scrollLeft: 0, didDrag: false });

  useEffect(() => {
    const el = tableContainerRef.current;
    if (!el) return;

    const updateWidth = () => setTableContainerWidth(el.clientWidth);
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [loading]);

  useEffect(() => {
    if (!draggingBookingId) return;

    const handleMouseMove = (e: MouseEvent) => {
      const state = dragStateRef.current;
      if (!state.bookingId) return;
      const stripEl = qrStripRefs.current[state.bookingId];
      if (!stripEl) return;
      const deltaX = e.pageX - state.startX;
      if (Math.abs(deltaX) > 5) {
        state.didDrag = true;
      }
      stripEl.scrollLeft = state.scrollLeft - deltaX;
    };

    const handleMouseUp = () => {
      setDraggingBookingId(null);
      // Reset didDrag on next tick so onClick fired right after mouseup can check it
      setTimeout(() => {
        dragStateRef.current.bookingId = null;
        dragStateRef.current.didDrag = false;
      }, 0);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [draggingBookingId]);

  const handleQrStripMouseDown = (bookingId: string, e: React.MouseEvent<HTMLDivElement>) => {
    // Only drag on primary mouse button, and ignore clicks directly on buttons
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const stripEl = qrStripRefs.current[bookingId];
    if (!stripEl) return;

    dragStateRef.current = {
      bookingId,
      startX: e.pageX,
      scrollLeft: stripEl.scrollLeft,
      didDrag: false,
    };
    setDraggingBookingId(bookingId);
  };

  const handleScrollQrStrip = (bookingId: string, direction: 'left' | 'right') => {
    const stripEl = qrStripRefs.current[bookingId];
    if (!stripEl) return;
    stripEl.scrollBy({
      left: direction === 'left' ? -300 : 300,
      behavior: 'smooth',
    });
  };

  // Refund states
  const [isRefundDialogOpen, setIsRefundDialogOpen] = useState<boolean>(false);
  const [selectedBookingForRefund, setSelectedBookingForRefund] = useState<Booking | null>(null);
  const [refundReason, setRefundReason] = useState<string>('');
  const [isRefundProcessing, setIsRefundProcessing] = useState<boolean>(false);

  const fetchBookings = useCallback(async (pageIndex: number, pageSize: number) => {
    setLoading(true);
    try {
      const params: any = {
        page: pageIndex,
        size: pageSize,
      };
      if (searchTerm) params.search = searchTerm;
      if (statusFilter) params.status = statusFilter;

      const response = await BookingService.getAllBookings(params);

      // Handle both array (legacy) and Page object responses
      if (Array.isArray(response)) {
        setBookings(response);
        setTotalBookings(response.length);
      } else if (response && response.content && Array.isArray(response.content)) {
        setBookings(response.content);
        setTotalBookings(response.totalElements ?? response.content.length);
      } else {
        setBookings([]);
        setTotalBookings(0);
      }
    } catch (error) {
      console.error('Failed to fetch bookings:', error);
    } finally {
      setLoading(false);
    }
  }, [searchTerm, statusFilter]);

  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      setPage(0);
      fetchBookings(0, rowsPerPage);
    }, 300);

    return () => clearTimeout(delayDebounceFn);
  }, [searchTerm, statusFilter, rowsPerPage, fetchBookings]);

  const handleChangePage = (_event: unknown, newPage: number) => {
    setPage(newPage);
    fetchBookings(newPage, rowsPerPage);
  };

  const handleChangeRowsPerPage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const newSize = parseInt(event.target.value, 10);
    setRowsPerPage(newSize);
    setPage(0);
    fetchBookings(0, newSize);
  };

  const handleClearFilters = () => {
    setSearchTerm('');
    setStatusFilter('');
    setPage(0);
    setRowsPerPage(25);
  };

  const handleRefresh = () => {
    // Clear cached ticket QRs so refreshed rows reflect latest check-in status
    setTicketDetailsCache({});
    setTicketErrorsMap({});
    setExpandedBookingIds({});
    fetchBookings(page, rowsPerPage);
  };

  const handleToggleExpand = async (bookingId: string) => {
    const isCurrentlyExpanded = Boolean(expandedBookingIds[bookingId]);
    setExpandedBookingIds(prev => ({ ...prev, [bookingId]: !isCurrentlyExpanded }));

    if (!isCurrentlyExpanded && !ticketDetailsCache[bookingId] && !loadingTicketsMap[bookingId]) {
      setLoadingTicketsMap(prev => ({ ...prev, [bookingId]: true }));
      setTicketErrorsMap(prev => {
        const next = { ...prev };
        delete next[bookingId];
        return next;
      });
      try {
        const detailed = await BookingService.getBookingTicketsWithQr(bookingId);
        setTicketDetailsCache(prev => ({ ...prev, [bookingId]: detailed }));
      } catch (err: any) {
        console.error('Failed to load ticket QRs for booking:', bookingId, err);
        setTicketErrorsMap(prev => ({
          ...prev,
          [bookingId]: err?.response?.data?.message || 'Failed to load ticket QR codes.',
        }));
      } finally {
        setLoadingTicketsMap(prev => ({ ...prev, [bookingId]: false }));
      }
    }
  };

  const handleSelectAllClick = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.checked) {
      setSelectedBookingIds(bookings.map(b => b.bookingId));
    } else {
      setSelectedBookingIds([]);
    }
  };

  const handleRowSelectClick = (bookingId: string) => {
    setSelectedBookingIds(prev =>
      prev.includes(bookingId) ? prev.filter(id => id !== bookingId) : [...prev, bookingId]
    );
  };

  const handleBulkDelete = () => {
    if (selectedBookingIds.length === 0) return;
    setIsBulkDeleteDialogOpen(true);
  };

  const confirmBulkDelete = async () => {
    setIsBulkDeleteDialogOpen(false);
    try {
      await Promise.all(selectedBookingIds.map(id => BookingService.deleteBooking(id)));
      setSelectedBookingIds([]);
      toast.success('Bookings deleted successfully');
      fetchBookings(page, rowsPerPage);
    } catch (error) {
      console.error('Failed to delete bookings:', error);
      toast.error('Failed to delete bookings');
    }
  };

  const handleOpenRefundDialog = (booking: Booking) => {
    setSelectedBookingForRefund(booking);
    setRefundReason('');
    setIsRefundDialogOpen(true);
  };

  const handleCloseRefundDialog = () => {
    setIsRefundDialogOpen(false);
    setSelectedBookingForRefund(null);
    setRefundReason('');
  };

  const processRefund = async () => {
    if (!selectedBookingForRefund || !refundReason.trim()) {
      toast.warning('Please provide a reason for the refund');
      return;
    }

    setIsRefundProcessing(true);
    try {
      const response = await paymentService.initiateRefund({
        bookingId: selectedBookingForRefund.bookingId,
        reason: refundReason,
        amount: selectedBookingForRefund.totalAmount,
      });

      if (response.success) {
        toast.success(`Refund processed successfully for booking ${selectedBookingForRefund.bookingReference}`);
        handleCloseRefundDialog();
        setTicketDetailsCache({});
        fetchBookings(page, rowsPerPage);
      } else {
        toast.error(response.message || 'Refund failed');
      }
    } catch (error: any) {
      console.error('Refund error:', error);
      toast.error(error.response?.data?.message || 'Failed to process refund. Please try again.');
    } finally {
      setIsRefundProcessing(false);
    }
  };

  const formatBookingDate = (dateValue?: string) => {
    if (!dateValue) return 'N/A';
    return new Date(dateValue).toLocaleDateString('en-GB', {
      timeZone: SRI_LANKA_TIME_ZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  const formatBookingTime = (dateValue?: string) => {
    if (!dateValue) return 'N/A';
    return new Date(dateValue).toLocaleTimeString('en-US', {
      timeZone: SRI_LANKA_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const getEventName = (b: Booking) => b.eventName || b.event?.name || 'N/A';

  const getCustomerName = (b: Booking) => {
    if (b.userFirstName && b.userLastName) {
      return `${b.userFirstName} ${b.userLastName}`;
    }
    return b.user ? `${b.user.firstName} ${b.user.lastName}` : 'N/A';
  };

  const getShowtimeDisplay = (b: Booking) => {
    const sched = b.eventSchedule || b.event?.eventSchedules?.find((s: any) => s.scheduleId === b.scheduleId);
    if (sched && sched.scheduleDate) {
      const dateStr = new Date(sched.scheduleDate).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const timeStr = sched.startTime
        ? `${sched.startTime.substring(0, 5)} - ${sched.endTime?.substring(0, 5) || ''}`
        : '';
      return `${dateStr} (${timeStr})`;
    }
    if (b.scheduleDate) {
      return `${b.scheduleDate} (${b.scheduleStartTime || ''})`;
    }
    return 'Default Showtime';
  };

  const getSeatLabel = (seat: BookingSeatInfo) => {
    if (seat.isSharedAreaTicket) {
      return `Shared Area #${seat.sharedAreaNumber || 1}`;
    }
    if (seat.seatRow && seat.seatNumber) {
      return `Row ${seat.seatRow}, Seat ${seat.seatNumber}${seat.section ? ` (${seat.section})` : ''}`;
    }
    if (seat.venueSeatId) {
      return `Seat ${seat.venueSeatId}`;
    }
    return seat.seatNumber ? `Seat ${seat.seatNumber}` : 'Ticket';
  };

  const handleDownloadQr = async (
    qrBase64: string,
    booking: Booking,
    detailedBooking: Booking | undefined,
    seatLabel: string,
    section?: string,
    ticketCode?: string,
    passIndex?: number,
    totalPasses?: number
  ) => {
    const sched = booking.eventSchedule || booking.event?.eventSchedules?.find((s: any) => s.scheduleId === booking.scheduleId);
    const eventDate = sched?.scheduleDate
      ? new Date(sched.scheduleDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
      : detailedBooking?.scheduleDate || booking.scheduleDate;
    const eventTime = sched?.startTime
      ? `${sched.startTime.substring(0, 5)}${sched.endTime ? ` - ${sched.endTime.substring(0, 5)}` : ''}`
      : detailedBooking?.scheduleStartTime || booking.scheduleStartTime;
    const venueName = detailedBooking?.venueName
      ? `${detailedBooking.venueName}${detailedBooking.venueAddress ? `, ${detailedBooking.venueAddress}` : ''}`
      : booking.venueName || booking.event?.venue?.name;
    const issuedAt = booking.bookingTime
      ? `${formatBookingDate(booking.bookingTime)}, ${formatBookingTime(booking.bookingTime)}`
      : undefined;

    await downloadLabeledTicketQrImage({
      qrBase64,
      bookingReference: booking.bookingReference,
      eventName: getEventName(booking),
      eventDate,
      eventTime,
      venueName,
      seatLabel,
      section,
      ticketCode,
      issuedAt,
      customerName: getCustomerName(booking),
      passIndex,
      totalPasses,
    });
  };

  const prepareExportData = () => {
    return bookings.map(b => {
      const sched = b.eventSchedule || b.event?.eventSchedules?.find((s: any) => s.scheduleId === b.scheduleId);
      const showtimeStr = sched && sched.scheduleDate
        ? `${sched.scheduleDate} (${sched.startTime?.substring(0, 5) || ''} - ${sched.endTime?.substring(0, 5) || ''})`
        : (b.scheduleDate ? `${b.scheduleDate} (${b.scheduleStartTime || ''})` : 'N/A');

      const cardType = [b.cardScheme || b.cardBrand, b.cardFundingMethod].filter(Boolean).join(' · ') || 'N/A';
      const maskedCard = b.cardMaskedNumber || (b.cardLast4 ? `**** ${b.cardLast4}` : 'N/A');

      return {
        'Booking Reference': b.bookingReference,
        'Event Name': getEventName(b),
        'Showtime Slot': showtimeStr,
        'Customer Name': getCustomerName(b),
        'NIC / ID': b.customerNic || b.user?.nic || 'N/A',
        'Tickets': b.numberOfTickets || b.ticketCount || 0,
        'Total Amount (Rs.)': b.totalAmount || 0,
        'Card Type': cardType,
        'Issuing Bank': b.cardIssuer || 'N/A',
        'Masked Card': maskedCard,
        'Card Expiry': b.cardExpiry || 'N/A',
        'Cardholder Name': b.cardholderName || 'N/A',
        'Booking Date': formatBookingDate(b.bookingTime),
        'Booking Time': formatBookingTime(b.bookingTime),
        'Status': b.status,
      };
    });
  };

  const handleExportExcel = () => {
    const data = prepareExportData();
    exportToExcel(data, `Bookings_Export_${new Date().toLocaleDateString()}`);
    toast.success('Exporting to Excel...');
  };

  const handleExportCSV = () => {
    const data = prepareExportData();
    exportToCSV(data, `Bookings_Export_${new Date().toLocaleDateString()}`);
    toast.success('Exporting to CSV...');
  };

  const getStatusChipColor = (status: BookingStatus) => {
    switch (status) {
      case BookingStatus.CONFIRMED:
        return 'success';
      case BookingStatus.PENDING:
        return 'warning';
      case BookingStatus.CANCELLED:
        return 'error';
      case BookingStatus.COMPLETED:
        return 'info';
      case BookingStatus.REFUNDED:
        return 'secondary';
      default:
        return 'default';
    }
  };

  const allCurrentSelected = bookings.length > 0 && bookings.every(b => selectedBookingIds.includes(b.bookingId));
  const someCurrentSelected = bookings.some(b => selectedBookingIds.includes(b.bookingId)) && !allCurrentSelected;

  return (
    <Box sx={{ p: 3 }}>
      <Grid container spacing={3}>
        <Grid item xs={12} display="flex" justifyContent="space-between" alignItems="center">
          <Typography variant="h4" sx={{ fontWeight: 600, color: '#1976d2' }}>Booking Management</Typography>
          <Box display="flex" alignItems="center">
            <Button
              variant="outlined"
              size="small"
              startIcon={<DownloadIcon />}
              onClick={handleExportExcel}
              sx={{ mr: 1 }}
            >
              Excel
            </Button>
            <Button
              variant="outlined"
              size="small"
              startIcon={<DownloadIcon />}
              onClick={handleExportCSV}
              sx={{ mr: 2 }}
            >
              CSV
            </Button>
            <IconButton onClick={handleRefresh} title="Refresh">
              <RefreshIcon />
            </IconButton>
          </Box>
        </Grid>

        {/* Search and Filter Section */}
        <Grid item xs={12}>
          <Paper sx={{ p: 2, borderRadius: 2 }}>
            <Grid container spacing={2} alignItems="center">
              <Grid item xs={12} md={6}>
                <TextField
                  fullWidth
                  size="small"
                  placeholder="Search by booking ID, customer name, or event"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  InputProps={{
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchIcon />
                      </InputAdornment>
                    ),
                  }}
                />
              </Grid>
              <Grid item xs={12} md={4}>
                <FormControl fullWidth size="small">
                  <InputLabel>Status</InputLabel>
                  <Select
                    value={statusFilter}
                    label="Status"
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <MenuItem value="">All Status</MenuItem>
                    <MenuItem value="PENDING">Pending</MenuItem>
                    <MenuItem value="CONFIRMED">Confirmed</MenuItem>
                    <MenuItem value="CANCELLED">Cancelled</MenuItem>
                    <MenuItem value="COMPLETED">Completed</MenuItem>
                    <MenuItem value="REFUNDED">Refunded</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={2}>
                <Button
                  fullWidth
                  variant="outlined"
                  onClick={handleClearFilters}
                  startIcon={<FilterIcon />}
                >
                  Clear Filters
                </Button>
              </Grid>
            </Grid>
          </Paper>
        </Grid>

        {/* Bulk Actions Toolbar */}
        {selectedBookingIds.length > 0 && (
          <Grid item xs={12}>
            <Paper sx={{ p: 2, backgroundColor: 'rgba(25, 118, 210, 0.05)' }}>
              <Box display="flex" justifyContent="space-between" alignItems="center">
                <Typography variant="body1" fontWeight={500}>
                  {selectedBookingIds.length} booking(s) selected
                </Typography>
                <Box>
                  <Button
                    variant="contained"
                    color="error"
                    size="small"
                    onClick={handleBulkDelete}
                  >
                    Delete Selected
                  </Button>
                </Box>
              </Box>
            </Paper>
          </Grid>
        )}

        {/* Collapsible Bookings Table */}
        <Grid item xs={12}>
          <Paper
            sx={{
              p: 2,
              borderRadius: 3,
              boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
              border: '1px solid rgba(0,0,0,0.05)',
            }}
          >
            {loading ? (
              <Box display="flex" justifyContent="center" p={4}>
                <CircularProgress size={40} thickness={4} />
              </Box>
            ) : (
              <>
                <TableContainer ref={tableContainerRef} sx={{ overflowX: 'auto' }}>
                  <Table size="small" sx={{ minWidth: 1120 }}>
                    <TableHead>
                      <TableRow
                        sx={{
                          backgroundColor: 'rgba(25, 118, 210, 0.1)',
                          '& th': {
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            py: 1.5,
                          },
                        }}
                      >
                        <TableCell padding="checkbox" sx={{ width: 42 }} />
                        <TableCell padding="checkbox" sx={{ width: 42 }}>
                          <Checkbox
                            size="small"
                            indeterminate={someCurrentSelected}
                            checked={allCurrentSelected}
                            onChange={handleSelectAllClick}
                          />
                        </TableCell>
                        <TableCell>Booking Ref</TableCell>
                        <TableCell>Event</TableCell>
                        <TableCell>Showtime Slot</TableCell>
                        <TableCell>Customer</TableCell>
                        <TableCell>ID / NIC</TableCell>
                        <TableCell align="center">Tickets</TableCell>
                        <TableCell>Amount</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Time</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell align="center">Actions</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {bookings.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={13} align="center" sx={{ py: 5 }}>
                            <Typography variant="body2" color="text.secondary">
                              No bookings found
                            </Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        bookings.map((booking) => {
                          const isExpanded = Boolean(expandedBookingIds[booking.bookingId]);
                          const isSelected = selectedBookingIds.includes(booking.bookingId);
                          const canRefund = booking.status === BookingStatus.CONFIRMED;
                          const detailedBooking = ticketDetailsCache[booking.bookingId];
                          const isLoadingTickets = Boolean(loadingTicketsMap[booking.bookingId]);
                          const ticketError = ticketErrorsMap[booking.bookingId];
                          const seats = detailedBooking?.seats || [];
                          const ticketCount = booking.numberOfTickets || booking.ticketCount || 0;
                          const isInactiveTicketStatus =
                            booking.status === BookingStatus.CANCELLED ||
                            booking.status === BookingStatus.REFUNDED ||
                            booking.status === BookingStatus.PENDING;

                          return (
                            <React.Fragment key={booking.bookingId}>
                              <TableRow
                                hover
                                selected={isSelected}
                                sx={{
                                  '& > td': {
                                    borderBottom: isExpanded ? 'none' : '1px solid rgba(0,0,0,0.06)',
                                    py: 1.1,
                                  },
                                }}
                              >
                                <TableCell padding="checkbox">
                                  <Tooltip title={isExpanded ? 'Hide Ticket QRs' : 'Show Purchased Ticket QRs'}>
                                    <IconButton
                                      size="small"
                                      onClick={() => handleToggleExpand(booking.bookingId)}
                                      aria-label="expand row"
                                      color={isExpanded ? 'primary' : 'default'}
                                    >
                                      {isExpanded ? <KeyboardArrowUpIcon /> : <KeyboardArrowDownIcon />}
                                    </IconButton>
                                  </Tooltip>
                                </TableCell>
                                <TableCell padding="checkbox">
                                  <Checkbox
                                    size="small"
                                    checked={isSelected}
                                    onChange={() => handleRowSelectClick(booking.bookingId)}
                                  />
                                </TableCell>
                                <TableCell sx={{ fontFamily: 'monospace', fontWeight: 600, whiteSpace: 'nowrap' }}>
                                  {booking.bookingReference}
                                </TableCell>
                                <TableCell sx={{ maxWidth: 200 }}>
                                  <Typography variant="body2" noWrap title={getEventName(booking)}>
                                    {getEventName(booking)}
                                  </Typography>
                                </TableCell>
                                <TableCell sx={{ maxWidth: 190 }}>
                                  <Typography variant="body2" noWrap title={getShowtimeDisplay(booking)}>
                                    {getShowtimeDisplay(booking)}
                                  </Typography>
                                </TableCell>
                                <TableCell sx={{ maxWidth: 170 }}>
                                  <Typography variant="body2" noWrap title={getCustomerName(booking)}>
                                    {getCustomerName(booking)}
                                  </Typography>
                                </TableCell>
                                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                  {booking.customerNic || booking.user?.nic || 'N/A'}
                                </TableCell>
                                <TableCell align="center">{ticketCount}</TableCell>
                                <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 500 }}>
                                  {booking.totalAmount != null ? `Rs. ${booking.totalAmount.toLocaleString()}` : 'N/A'}
                                </TableCell>
                                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                  {formatBookingDate(booking.bookingTime)}
                                </TableCell>
                                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                  {formatBookingTime(booking.bookingTime)}
                                </TableCell>
                                <TableCell>
                                  <Chip
                                    label={booking.status}
                                    color={getStatusChipColor(booking.status)}
                                    variant="outlined"
                                    size="small"
                                    sx={{ fontWeight: 500 }}
                                  />
                                </TableCell>
                                <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                                  <Tooltip title={isExpanded ? 'Hide Ticket QRs' : 'View Ticket QRs'}>
                                    <IconButton
                                      size="small"
                                      color={isExpanded ? 'primary' : 'default'}
                                      onClick={() => handleToggleExpand(booking.bookingId)}
                                    >
                                      <QrCodeIcon fontSize="small" />
                                    </IconButton>
                                  </Tooltip>
                                  <Tooltip title={canRefund ? 'Process Refund' : 'Only confirmed bookings can be refunded'}>
                                    <span>
                                      <IconButton
                                        size="small"
                                        color="secondary"
                                        onClick={() => handleOpenRefundDialog(booking)}
                                        disabled={!canRefund}
                                      >
                                        <RefundIcon fontSize="small" />
                                      </IconButton>
                                    </span>
                                  </Tooltip>
                                </TableCell>
                              </TableRow>

                              {/* Collapsible Ticket QR Panel */}
                              <TableRow>
                                <TableCell
                                  colSpan={13}
                                  sx={{
                                    py: 0,
                                    px: 0,
                                    backgroundColor: '#f8fafc',
                                    borderBottom: isExpanded ? '1px solid rgba(0,0,0,0.12)' : 'none',
                                  }}
                                >
                                  <Collapse in={isExpanded} timeout="auto" unmountOnExit>
                                    <Box
                                      sx={{
                                        p: 2.5,
                                        position: 'sticky',
                                        left: 0,
                                        width: tableContainerWidth > 0 ? `${tableContainerWidth}px` : '100%',
                                        maxWidth: '100%',
                                        boxSizing: 'border-box',
                                      }}
                                    >
                                      <Box
                                        sx={{
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          alignItems: 'center',
                                          flexWrap: 'wrap',
                                          gap: 1,
                                          mb: 2,
                                        }}
                                      >
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                                          <QrCodeIcon color="primary" fontSize="small" />
                                          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                                            Purchased Tickets &amp; QR Codes — {booking.bookingReference}
                                          </Typography>
                                          <Chip
                                            label={`${seats.length || ticketCount} Ticket${(seats.length || ticketCount) === 1 ? '' : 's'}`}
                                            size="small"
                                            color="primary"
                                            variant="outlined"
                                          />
                                          {seats.length > 1 && (
                                            <Chip
                                              icon={<DragIcon sx={{ fontSize: '14px !important' }} />}
                                              label="Drag to slide"
                                              size="small"
                                              variant="outlined"
                                              sx={{ fontSize: '0.7rem', color: 'text.secondary', borderColor: 'rgba(0,0,0,0.15)' }}
                                            />
                                          )}
                                        </Box>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                          <Typography variant="caption" color="text.secondary">
                                            {detailedBooking?.customerEmail || booking.customerEmail || booking.user?.email || ''}
                                            {(detailedBooking?.customerPhone || booking.customerPhone)
                                              ? ` · ${detailedBooking?.customerPhone || booking.customerPhone}`
                                              : ''}
                                          </Typography>
                                          {seats.length > 1 && (
                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, ml: 1 }}>
                                              <IconButton
                                                size="small"
                                                onClick={() => handleScrollQrStrip(booking.bookingId, 'left')}
                                                aria-label="Scroll tickets left"
                                                sx={{ border: '1px solid rgba(0,0,0,0.12)', bgcolor: '#fff' }}
                                              >
                                                <ChevronLeftIcon fontSize="small" />
                                              </IconButton>
                                              <IconButton
                                                size="small"
                                                onClick={() => handleScrollQrStrip(booking.bookingId, 'right')}
                                                aria-label="Scroll tickets right"
                                                sx={{ border: '1px solid rgba(0,0,0,0.12)', bgcolor: '#fff' }}
                                              >
                                                <ChevronRightIcon fontSize="small" />
                                              </IconButton>
                                            </Box>
                                          )}
                                        </Box>
                                      </Box>

                                      {isInactiveTicketStatus && (
                                        <Alert
                                          severity={booking.status === BookingStatus.PENDING ? 'warning' : 'error'}
                                          sx={{ mb: 2, py: 0.5 }}
                                        >
                                          This booking is <strong>{booking.status}</strong> — these ticket QR codes are not valid for venue entry.
                                        </Alert>
                                      )}

                                      {(() => {
                                        const cardSource =
                                          detailedBooking &&
                                          (detailedBooking.cardScheme ||
                                            detailedBooking.cardBrand ||
                                            detailedBooking.cardIssuer ||
                                            detailedBooking.cardMaskedNumber ||
                                            detailedBooking.cardLast4 ||
                                            detailedBooking.cardExpiry ||
                                            detailedBooking.cardholderName)
                                            ? detailedBooking
                                            : booking;
                                        const hasCardInfo = Boolean(
                                          cardSource.cardScheme ||
                                            cardSource.cardBrand ||
                                            cardSource.cardIssuer ||
                                            cardSource.cardMaskedNumber ||
                                            cardSource.cardLast4 ||
                                            cardSource.cardExpiry ||
                                            cardSource.cardholderName
                                        );
                                        const cardTypeLabel = [
                                          cardSource.cardScheme || cardSource.cardBrand,
                                          cardSource.cardFundingMethod,
                                        ]
                                          .filter(Boolean)
                                          .join(' · ');
                                        const maskedCardLabel =
                                          cardSource.cardMaskedNumber ||
                                          (cardSource.cardLast4 ? `•••• ${cardSource.cardLast4}` : '');

                                        return (
                                          <Paper
                                            variant="outlined"
                                            sx={{
                                              p: 2,
                                              mb: 2,
                                              borderRadius: 2,
                                              bgcolor: '#ffffff',
                                            }}
                                          >
                                            <Box
                                              sx={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                flexWrap: 'wrap',
                                                gap: 1,
                                                mb: hasCardInfo ? 1.5 : 0,
                                              }}
                                            >
                                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                                                <CreditCardIcon color="primary" fontSize="small" />
                                                <Typography
                                                  variant="subtitle2"
                                                  sx={{ fontWeight: 700, color: '#1976d2' }}
                                                >
                                                  Payment Card Details
                                                </Typography>
                                                {cardTypeLabel && (
                                                  <Chip
                                                    size="small"
                                                    color="primary"
                                                    variant="outlined"
                                                    label={cardTypeLabel}
                                                    sx={{ fontWeight: 600, ml: 0.5 }}
                                                  />
                                                )}
                                              </Box>
                                              {!hasCardInfo && (
                                                <Typography variant="caption" color="text.secondary">
                                                  {isInactiveTicketStatus
                                                    ? 'No card payment completed for this booking.'
                                                    : 'Card details not recorded yet (use "Sync Past Card Details" in Transactions to backfill).'}
                                                </Typography>
                                              )}
                                            </Box>

                                            {hasCardInfo && (
                                              <Grid container spacing={2}>
                                                <Grid item xs={6} sm={4} md={2}>
                                                  <Typography variant="caption" color="text.secondary" display="block">
                                                    Card Type
                                                  </Typography>
                                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                                    {cardTypeLabel || 'N/A'}
                                                  </Typography>
                                                </Grid>
                                                <Grid item xs={6} sm={4} md={3}>
                                                  <Typography variant="caption" color="text.secondary" display="block">
                                                    Issuing Bank
                                                  </Typography>
                                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                                    {cardSource.cardIssuer || 'N/A'}
                                                  </Typography>
                                                </Grid>
                                                <Grid item xs={6} sm={4} md={2.5}>
                                                  <Typography variant="caption" color="text.secondary" display="block">
                                                    Masked Card
                                                  </Typography>
                                                  <Typography variant="body2" sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
                                                    {maskedCardLabel || 'N/A'}
                                                  </Typography>
                                                </Grid>
                                                <Grid item xs={6} sm={4} md={1.5}>
                                                  <Typography variant="caption" color="text.secondary" display="block">
                                                    Expiry
                                                  </Typography>
                                                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                                                    {cardSource.cardExpiry || 'N/A'}
                                                  </Typography>
                                                </Grid>
                                                <Grid item xs={6} sm={4} md={1.5}>
                                                  <Typography variant="caption" color="text.secondary" display="block">
                                                    Cardholder
                                                  </Typography>
                                                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                                                    {cardSource.cardholderName || 'N/A'}
                                                  </Typography>
                                                </Grid>
                                                <Grid item xs={6} sm={4} md={1.5}>
                                                  <Typography variant="caption" color="text.secondary" display="block">
                                                    Brand
                                                  </Typography>
                                                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                                                    {cardSource.cardBrand || 'N/A'}
                                                  </Typography>
                                                </Grid>
                                              </Grid>
                                            )}
                                          </Paper>
                                        );
                                      })()}

                                      {isLoadingTickets ? (
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 3, justifyContent: 'center' }}>
                                          <CircularProgress size={24} />
                                          <Typography variant="body2" color="text.secondary">
                                            Loading ticket QR codes...
                                          </Typography>
                                        </Box>
                                      ) : ticketError ? (
                                        <Alert
                                          severity="error"
                                          action={
                                            <Button
                                              color="inherit"
                                              size="small"
                                              onClick={() => {
                                                setExpandedBookingIds(prev => ({ ...prev, [booking.bookingId]: false }));
                                                setTimeout(() => handleToggleExpand(booking.bookingId), 0);
                                              }}
                                            >
                                              Retry
                                            </Button>
                                          }
                                        >
                                          {ticketError}
                                        </Alert>
                                      ) : seats.length === 0 ? (
                                        <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                                          No individual ticket records found for this booking.
                                        </Typography>
                                      ) : (
                                        <Box
                                          ref={(el: HTMLDivElement | null) => {
                                            qrStripRefs.current[booking.bookingId] = el;
                                          }}
                                          onMouseDown={(e) => handleQrStripMouseDown(booking.bookingId, e)}
                                          sx={{
                                            display: 'flex',
                                            flexWrap: 'nowrap',
                                            gap: 2,
                                            overflowX: 'auto',
                                            pb: 1.5,
                                            pt: 0.5,
                                            px: 0.5,
                                            cursor: draggingBookingId === booking.bookingId ? 'grabbing' : 'grab',
                                            userSelect: 'none',
                                            WebkitOverflowScrolling: 'touch',
                                            '&::-webkit-scrollbar': { height: 7 },
                                            '&::-webkit-scrollbar-track': {
                                              backgroundColor: 'rgba(0,0,0,0.05)',
                                              borderRadius: 4,
                                            },
                                            '&::-webkit-scrollbar-thumb': {
                                              backgroundColor: 'rgba(25, 118, 210, 0.35)',
                                              borderRadius: 4,
                                              '&:hover': { backgroundColor: 'rgba(25, 118, 210, 0.55)' },
                                            },
                                          }}
                                        >
                                          {seats.map((seat, idx) => {
                                            const qrSrc = seat.ticketQrCodeBase64 || detailedBooking?.qrCodeBase64;
                                            const seatLabel = getSeatLabel(seat);
                                            const ticketCode = seat.ticketCode || `TICKET-${idx + 1}`;

                                            return (
                                              <Box
                                                key={seat.bookingSeatId || `${booking.bookingId}-${idx}`}
                                                sx={{ minWidth: 245, maxWidth: 245, flexShrink: 0 }}
                                              >
                                                <Card
                                                  variant="outlined"
                                                  sx={{
                                                    borderRadius: 2,
                                                    height: '100%',
                                                    opacity: isInactiveTicketStatus ? 0.72 : 1,
                                                    borderColor: seat.checkedIn ? 'success.main' : 'divider',
                                                  }}
                                                >
                                                  <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                                                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                                                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                                                        Ticket {idx + 1} of {seats.length}
                                                      </Typography>
                                                      <Chip
                                                        size="small"
                                                        icon={seat.checkedIn ? <CheckCircleIcon /> : <PendingCheckInIcon />}
                                                        label={seat.checkedIn ? 'Checked In' : 'Not Checked In'}
                                                        color={seat.checkedIn ? 'success' : 'default'}
                                                        variant={seat.checkedIn ? 'filled' : 'outlined'}
                                                        sx={{ height: 22, fontSize: '0.7rem' }}
                                                      />
                                                    </Box>

                                                    <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }} noWrap title={seatLabel}>
                                                      {seatLabel}
                                                    </Typography>

                                                    <Typography
                                                      variant="caption"
                                                      sx={{
                                                        display: 'block',
                                                        fontFamily: 'monospace',
                                                        fontWeight: 600,
                                                        color: 'primary.main',
                                                        mb: 0.5,
                                                      }}
                                                    >
                                                      {ticketCode}
                                                    </Typography>

                                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
                                                      Price: Rs. {seat.price != null ? Number(seat.price).toLocaleString() : '0'}
                                                    </Typography>

                                                    <Divider sx={{ mb: 1.5 }} />

                                                    {qrSrc ? (
                                                      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                                                        <Box
                                                          onClick={() => {
                                                            if (dragStateRef.current.didDrag) return;
                                                            const sched = booking.eventSchedule || booking.event?.eventSchedules?.find((s: any) => s.scheduleId === booking.scheduleId);
                                                            setQrPreview({
                                                              qrBase64: qrSrc,
                                                              ticketCode,
                                                              seatLabel,
                                                              section: seat.section,
                                                              bookingReference: booking.bookingReference,
                                                              eventName: getEventName(booking),
                                                              eventDate: sched?.scheduleDate
                                                                ? new Date(sched.scheduleDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                                                                : detailedBooking?.scheduleDate || booking.scheduleDate,
                                                              eventTime: sched?.startTime
                                                                ? `${sched.startTime.substring(0, 5)}${sched.endTime ? ` - ${sched.endTime.substring(0, 5)}` : ''}`
                                                                : detailedBooking?.scheduleStartTime || booking.scheduleStartTime,
                                                              venueName: detailedBooking?.venueName || booking.venueName || booking.event?.venue?.name,
                                                              issuedAt: booking.bookingTime
                                                                ? `${formatBookingDate(booking.bookingTime)}, ${formatBookingTime(booking.bookingTime)}`
                                                                : undefined,
                                                              customerName: getCustomerName(booking),
                                                              passIndex: idx + 1,
                                                              totalPasses: seats.length,
                                                            });
                                                          }}
                                                          sx={{
                                                            p: 1,
                                                            bgcolor: '#ffffff',
                                                            border: '1px solid rgba(0,0,0,0.12)',
                                                            borderRadius: 1.5,
                                                            cursor: draggingBookingId === booking.bookingId ? 'grabbing' : 'pointer',
                                                            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                                                            '&:hover': {
                                                              transform: 'scale(1.03)',
                                                              boxShadow: 2,
                                                            },
                                                          }}
                                                          title="Click to enlarge QR code (or drag to slide)"
                                                        >
                                                          <img
                                                            src={`data:image/png;base64,${qrSrc}`}
                                                            alt={`QR for ${ticketCode}`}
                                                            draggable={false}
                                                            style={{ width: 124, height: 124, display: 'block', pointerEvents: 'none' }}
                                                          />
                                                        </Box>
                                                        <Button
                                                          size="small"
                                                          variant="text"
                                                          startIcon={<DownloadIcon sx={{ fontSize: 16 }} />}
                                                          onClick={() =>
                                                            handleDownloadQr(
                                                              qrSrc,
                                                              booking,
                                                              detailedBooking,
                                                              seatLabel,
                                                              seat.section,
                                                              ticketCode,
                                                              idx + 1,
                                                              seats.length
                                                            )
                                                          }
                                                          sx={{ fontSize: '0.72rem', textTransform: 'none', py: 0.25 }}
                                                        >
                                                          Download QR
                                                        </Button>
                                                      </Box>
                                                    ) : (
                                                      <Typography variant="caption" color="text.secondary">
                                                        QR unavailable
                                                      </Typography>
                                                    )}
                                                  </CardContent>
                                                </Card>
                                              </Box>
                                            );
                                          })}
                                        </Box>
                                      )}
                                    </Box>
                                  </Collapse>
                                </TableCell>
                              </TableRow>
                            </React.Fragment>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>

                <TablePagination
                  component="div"
                  count={totalBookings}
                  page={page}
                  onPageChange={handleChangePage}
                  rowsPerPage={rowsPerPage}
                  onRowsPerPageChange={handleChangeRowsPerPage}
                  rowsPerPageOptions={[10, 25, 50, 100]}
                />
              </>
            )}
          </Paper>
        </Grid>
      </Grid>

      {/* Enlarged QR Preview Dialog */}
      <Dialog open={Boolean(qrPreview)} onClose={() => setQrPreview(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', pb: 1 }}>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {qrPreview?.seatLabel}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {qrPreview?.bookingReference} · {qrPreview?.customerName}
            </Typography>
          </Box>
          <IconButton size="small" onClick={() => setQrPreview(null)}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent sx={{ textAlign: 'center', pt: 2 }}>
          {qrPreview && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {qrPreview.eventName}
              </Typography>
              <Box
                sx={{
                  display: 'inline-block',
                  p: 2,
                  bgcolor: '#ffffff',
                  border: '1px solid rgba(0,0,0,0.12)',
                  borderRadius: 2,
                }}
              >
                <img
                  src={`data:image/png;base64,${qrPreview.qrBase64}`}
                  alt={`QR for ${qrPreview.ticketCode}`}
                  style={{ width: 240, height: 240, display: 'block' }}
                />
              </Box>
              <Typography
                variant="body2"
                sx={{ fontFamily: 'monospace', fontWeight: 700, color: 'primary.main', mt: 2 }}
              >
                {qrPreview.ticketCode}
              </Typography>
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setQrPreview(null)}>Close</Button>
          {qrPreview && (
            <Button
              variant="contained"
              startIcon={<DownloadIcon />}
              onClick={() =>
                downloadLabeledTicketQrImage({
                  qrBase64: qrPreview.qrBase64,
                  bookingReference: qrPreview.bookingReference,
                  eventName: qrPreview.eventName,
                  eventDate: qrPreview.eventDate,
                  eventTime: qrPreview.eventTime,
                  venueName: qrPreview.venueName,
                  seatLabel: qrPreview.seatLabel,
                  section: qrPreview.section,
                  ticketCode: qrPreview.ticketCode,
                  issuedAt: qrPreview.issuedAt,
                  customerName: qrPreview.customerName,
                  passIndex: qrPreview.passIndex,
                  totalPasses: qrPreview.totalPasses,
                })
              }
            >
              Download PNG
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {/* Bulk Delete Confirmation Dialog */}
      <Dialog
        open={isBulkDeleteDialogOpen}
        onClose={() => setIsBulkDeleteDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle sx={{ backgroundColor: '#f5f5f5', fontWeight: 600 }}>
          Confirm Bulk Delete
        </DialogTitle>
        <DialogContent sx={{ mt: 2 }}>
          <Typography>
            Are you sure you want to delete {selectedBookingIds.length} booking(s)?
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            This action cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ p: 2, backgroundColor: '#f5f5f5' }}>
          <Button
            onClick={() => setIsBulkDeleteDialogOpen(false)}
            sx={{ fontWeight: 500 }}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={confirmBulkDelete}
            sx={{ fontWeight: 500 }}
          >
            Delete {selectedBookingIds.length} Booking(s)
          </Button>
        </DialogActions>
      </Dialog>

      {/* Refund Confirmation Dialog */}
      <Dialog
        open={isRefundDialogOpen}
        onClose={handleCloseRefundDialog}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle sx={{ backgroundColor: '#f5f5f5', fontWeight: 600 }}>
          Process Refund
        </DialogTitle>
        <DialogContent sx={{ mt: 2 }}>
          <Typography variant="body1" gutterBottom>
            Are you sure you want to refund booking <strong>{selectedBookingForRefund?.bookingReference}</strong>?
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            This will refund the full amount of <strong>Rs. {selectedBookingForRefund?.totalAmount?.toLocaleString()}</strong> to the customer.
          </Typography>

          <TextField
            fullWidth
            label="Refund Reason"
            placeholder="Enter the reason for this refund (e.g., Event cancelled, Customer request)"
            multiline
            rows={3}
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            required
            autoFocus
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2, backgroundColor: '#f5f5f5' }}>
          <Button
            onClick={handleCloseRefundDialog}
            disabled={isRefundProcessing}
            sx={{ fontWeight: 500 }}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            color="secondary"
            onClick={processRefund}
            disabled={isRefundProcessing || !refundReason.trim()}
            startIcon={isRefundProcessing ? <CircularProgress size={20} color="inherit" /> : <RefundIcon />}
            sx={{ fontWeight: 500 }}
          >
            {isRefundProcessing ? 'Processing...' : 'Confirm Refund'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default Bookings;
