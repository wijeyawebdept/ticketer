import React, { useState, useEffect, useMemo } from 'react';
import {
  Box,
  Typography,
  Paper,
  Grid,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  IconButton,
  CircularProgress,
  Chip,
  TextField,
  InputAdornment,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Divider,
} from '@mui/material';
import {
  Visibility as VisibilityIcon,
  Refresh as RefreshIcon,
  Search as SearchIcon,
  FilterList as FilterListIcon,
  Download as DownloadIcon,
  CreditCard as CreditCardIcon,
  Sync as SyncIcon,
} from '@mui/icons-material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import { toast } from 'react-toastify';
import { TransactionService } from '../../services';
import { Transaction, TransactionStatus } from '../../types';
import { exportToExcel, exportToCSV } from '../../utils/exportUtils';

const SRI_LANKA_TIME_ZONE = 'Asia/Colombo';

const Transactions: React.FC = () => {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('SUCCESS');
  const [syncingCards, setSyncingCards] = useState<boolean>(false);
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [isDetailsDialogOpen, setIsDetailsDialogOpen] = useState<boolean>(false);

  useEffect(() => {
    fetchTransactions();
  }, []);

  const fetchTransactions = async () => {
    setLoading(true);
    try {
      const data = await TransactionService.getAllTransactions();
      setTransactions(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Failed to fetch transactions:', error);
      toast.error('Failed to load transactions');
    } finally {
      setLoading(false);
    }
  };

  const handleSyncCardDetails = async () => {
    setSyncingCards(true);
    try {
      const result = await TransactionService.syncMissingCardDetails(50);
      if (result.synced > 0) {
        toast.success(
          `Synced card details for ${result.synced} transaction${result.synced === 1 ? '' : 's'}${
            result.remaining > 0 ? ` (${result.remaining} more remaining — click Sync again)` : ''
          }`
        );
      } else if (result.totalCandidates === 0) {
        toast.info('All successful transactions already have card details.');
      } else {
        toast.info(
          `Checked ${result.totalCandidates} transaction${result.totalCandidates === 1 ? '' : 's'}: no additional card metadata returned by MPGS.`
        );
      }
      await fetchTransactions();
    } catch (error: any) {
      console.error('Failed to sync card details:', error);
      toast.error(error?.response?.data?.message || 'Failed to sync past card details from MPGS');
    } finally {
      setSyncingCards(false);
    }
  };

  const handleViewDetails = (transaction: Transaction) => {
    setSelectedTransaction(transaction);
    setIsDetailsDialogOpen(true);
  };

  const handleDetailsDialogClose = () => {
    setIsDetailsDialogOpen(false);
    setSelectedTransaction(null);
  };

  const formatDateTime = (value?: string) => {
    if (!value) return 'N/A';
    const dt = new Date(value);
    if (Number.isNaN(dt.getTime())) return value;
    return dt.toLocaleString('en-GB', {
      timeZone: SRI_LANKA_TIME_ZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };

  const getCustomerName = (tx: Transaction) => {
    if (tx.customerName) return tx.customerName;
    if (tx.booking?.user) {
      return `${tx.booking.user.firstName} ${tx.booking.user.lastName}`;
    }
    return 'N/A';
  };

  const getBookingRef = (tx: Transaction) =>
    tx.bookingReference || tx.booking?.bookingReference || tx.bookingId || tx.booking?.id || 'N/A';

  const getEventName = (tx: Transaction) =>
    tx.eventName || tx.booking?.eventName || tx.booking?.event?.name || 'N/A';

  const getCardTypeLabel = (tx: Transaction) => {
    const scheme = tx.cardScheme || tx.cardBrand;
    const funding = tx.cardFundingMethod;
    return scheme ? [scheme, funding].filter(Boolean).join(' · ') : 'N/A';
  };

  const getMaskedCardLabel = (tx: Transaction) =>
    tx.cardMaskedNumber || (tx.cardLast4 ? `•••• ${tx.cardLast4}` : 'N/A');

  const getStatusChipColor = (status?: TransactionStatus | string) => {
    switch (String(status || '').toUpperCase()) {
      case 'SUCCESS':
      case 'COMPLETED':
        return 'success';
      case 'PENDING':
        return 'warning';
      case 'FAILED':
      case 'CANCELLED':
        return 'error';
      case 'REFUNDED':
        return 'info';
      default:
        return 'default';
    }
  };

  const filteredTransactions = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (statusFilter && String(tx.status || '').toUpperCase() !== statusFilter) {
        return false;
      }
      if (!query) return true;
      const haystack = [
        tx.bookingReference,
        tx.transactionReference,
        tx.paymentReference,
        getCustomerName(tx),
        tx.customerEmail,
        getEventName(tx),
        tx.cardScheme,
        tx.cardBrand,
        tx.cardFundingMethod,
        tx.cardIssuer,
        tx.cardMaskedNumber,
        tx.cardLast4,
        tx.cardholderName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [transactions, searchTerm, statusFilter]);

  const prepareExportData = () =>
    filteredTransactions.map((tx) => ({
      'Booking Ref': getBookingRef(tx),
      'Event': getEventName(tx),
      'Customer': getCustomerName(tx),
      'Customer Email': tx.customerEmail || tx.booking?.user?.email || 'N/A',
      'Type': tx.type || 'PAYMENT',
      'Amount (Rs.)': tx.amount ?? 0,
      'Payment Method': tx.paymentMethod || 'N/A',
      'Card Type': getCardTypeLabel(tx),
      'Issuing Bank': tx.cardIssuer || 'N/A',
      'Masked Card': getMaskedCardLabel(tx),
      'Card Expiry': tx.cardExpiry || 'N/A',
      'Cardholder Name': tx.cardholderName || 'N/A',
      'Status': tx.status || 'N/A',
      'Transaction Ref': tx.transactionReference || tx.paymentReference || 'N/A',
      'Date (SLT)': formatDateTime(tx.transactionDate || tx.createdAt),
    }));

  const handleExportExcel = () => {
    exportToExcel(prepareExportData(), `Transactions_Export_${new Date().toLocaleDateString()}`);
    toast.success('Exporting transactions to Excel...');
  };

  const handleExportCSV = () => {
    exportToCSV(prepareExportData(), `Transactions_Export_${new Date().toLocaleDateString()}`);
    toast.success('Exporting transactions to CSV...');
  };

  const columns: GridColDef[] = [
    {
      field: 'bookingReference',
      headerName: 'Booking Ref',
      width: 140,
      valueGetter: (params) => getBookingRef(params.row as Transaction),
    },
    {
      field: 'eventName',
      headerName: 'Event',
      flex: 1,
      minWidth: 160,
      valueGetter: (params) => getEventName(params.row as Transaction),
    },
    {
      field: 'customerName',
      headerName: 'Customer',
      flex: 1,
      minWidth: 150,
      valueGetter: (params) => getCustomerName(params.row as Transaction),
    },
    {
      field: 'amount',
      headerName: 'Amount',
      width: 120,
      valueFormatter: (params) =>
        params.value != null ? `Rs. ${Number(params.value).toLocaleString()}` : 'Rs. 0',
    },
    {
      field: 'cardScheme',
      headerName: 'Card Type',
      width: 195,
      valueGetter: (params) => getCardTypeLabel(params.row as Transaction),
    },
    {
      field: 'cardIssuer',
      headerName: 'Issuing Bank',
      flex: 1,
      minWidth: 170,
      valueGetter: (params) => params.row.cardIssuer || 'N/A',
    },
    {
      field: 'cardMaskedNumber',
      headerName: 'Card',
      width: 165,
      valueGetter: (params) => getMaskedCardLabel(params.row as Transaction),
    },
    {
      field: 'cardExpiry',
      headerName: 'Expiry',
      width: 85,
      valueGetter: (params) => params.row.cardExpiry || 'N/A',
    },
    {
      field: 'transactionDate',
      headerName: 'Date (SLT)',
      width: 175,
      valueGetter: (params) => params.row.transactionDate || params.row.createdAt,
      valueFormatter: (params) => formatDateTime(params.value as string),
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 125,
      renderCell: (params: GridRenderCellParams) => (
        <Chip
          label={params.value}
          color={getStatusChipColor(params.value as string)}
          variant="outlined"
          size="small"
          sx={{ fontWeight: 500 }}
        />
      ),
    },
    {
      field: 'actions',
      headerName: 'Actions',
      width: 85,
      sortable: false,
      renderCell: (params: GridRenderCellParams) => (
        <IconButton
          onClick={() => handleViewDetails(params.row as Transaction)}
          size="small"
          color="primary"
          sx={{
            backgroundColor: 'rgba(25, 118, 210, 0.1)',
            '&:hover': {
              backgroundColor: 'rgba(25, 118, 210, 0.2)',
            },
          }}
        >
          <VisibilityIcon fontSize="small" />
        </IconButton>
      ),
    },
  ];

  return (
    <Box sx={{ p: 3 }}>
      <Grid container spacing={3}>
        <Grid item xs={12} display="flex" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <CreditCardIcon color="primary" />
            <Typography variant="h4" sx={{ fontWeight: 600, color: '#1976d2' }}>
              Payment Transactions &amp; Card Details
            </Typography>
          </Box>
          <Box display="flex" alignItems="center" gap={1} flexWrap="wrap">
            <Button
              variant="contained"
              size="small"
              startIcon={syncingCards ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
              onClick={handleSyncCardDetails}
              disabled={syncingCards || loading}
            >
              {syncingCards ? 'Syncing...' : 'Sync Past Card Details'}
            </Button>
            <Button
              variant="outlined"
              size="small"
              startIcon={<DownloadIcon />}
              onClick={handleExportExcel}
              disabled={filteredTransactions.length === 0}
            >
              Excel
            </Button>
            <Button
              variant="outlined"
              size="small"
              startIcon={<DownloadIcon />}
              onClick={handleExportCSV}
              disabled={filteredTransactions.length === 0}
            >
              CSV
            </Button>
            <IconButton onClick={fetchTransactions} title="Refresh">
              <RefreshIcon />
            </IconButton>
          </Box>
        </Grid>

        {/* Search & Filter Toolbar */}
        <Grid item xs={12}>
          <Paper
            sx={{
              p: 2,
              borderRadius: 3,
              boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
              border: '1px solid rgba(0,0,0,0.05)',
            }}
          >
            <Grid container spacing={2} alignItems="center">
              <Grid item xs={12} md={6}>
                <TextField
                  fullWidth
                  size="small"
                  placeholder="Search by booking ref, customer, bank, card type, masked card..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  InputProps={{
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchIcon color="action" />
                      </InputAdornment>
                    ),
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Status</InputLabel>
                  <Select
                    value={statusFilter}
                    label="Status"
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <MenuItem value="">All Statuses</MenuItem>
                    <MenuItem value="SUCCESS">Success</MenuItem>
                    <MenuItem value="PENDING">Pending</MenuItem>
                    <MenuItem value="FAILED">Failed</MenuItem>
                    <MenuItem value="CANCELLED">Cancelled</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <Button
                  fullWidth
                  variant="outlined"
                  startIcon={<FilterListIcon />}
                  onClick={() => {
                    setSearchTerm('');
                    setStatusFilter('');
                  }}
                >
                  Clear Filters
                </Button>
              </Grid>
            </Grid>
          </Paper>
        </Grid>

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
              <Box display="flex" justifyContent="center" p={3}>
                <CircularProgress size={40} thickness={4} />
              </Box>
            ) : (
              <DataGrid
                rows={filteredTransactions}
                getRowId={(row) => row.id || row.transactionId}
                columns={columns}
                initialState={{
                  pagination: {
                    paginationModel: {
                      pageSize: 25,
                    },
                  },
                }}
                pageSizeOptions={[10, 25, 50, 100]}
                disableRowSelectionOnClick
                autoHeight
                sx={{
                  '& .MuiDataGrid-columnHeaders': {
                    backgroundColor: 'rgba(25, 118, 210, 0.1)',
                    borderRadius: '8px 8px 0 0',
                  },
                  '& .MuiDataGrid-cell': {
                    borderBottom: '1px solid rgba(0,0,0,0.05)',
                  },
                  '& .MuiDataGrid-row:hover': {
                    backgroundColor: 'rgba(25, 118, 210, 0.04)',
                  },
                }}
              />
            )}
          </Paper>
        </Grid>
      </Grid>

      {/* Transaction Details Dialog */}
      <Dialog open={isDetailsDialogOpen} onClose={handleDetailsDialogClose} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 600, color: '#1976d2' }}>Transaction &amp; Card Details</DialogTitle>
        <DialogContent>
          {selectedTransaction && (
            <Box sx={{ pt: 1 }}>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Booking Reference</Typography>
                  <Typography variant="body1" sx={{ fontWeight: 600 }}>
                    {getBookingRef(selectedTransaction)}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Status</Typography>
                  <Box mt={0.25}>
                    <Chip
                      label={selectedTransaction.status}
                      color={getStatusChipColor(selectedTransaction.status)}
                      variant="outlined"
                      size="small"
                      sx={{ fontWeight: 600 }}
                    />
                  </Box>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Event</Typography>
                  <Typography variant="body1">{getEventName(selectedTransaction)}</Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Customer</Typography>
                  <Typography variant="body1">
                    {getCustomerName(selectedTransaction)}
                    {selectedTransaction.customerEmail ? ` (${selectedTransaction.customerEmail})` : ''}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Amount</Typography>
                  <Typography variant="body1" sx={{ fontWeight: 600 }}>
                    Rs. {Number(selectedTransaction.amount || 0).toLocaleString()}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Transaction Date (SLT)</Typography>
                  <Typography variant="body1">
                    {formatDateTime(selectedTransaction.transactionDate || selectedTransaction.createdAt)}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Payment Method / Type</Typography>
                  <Typography variant="body1">
                    {[selectedTransaction.paymentMethod, selectedTransaction.type].filter(Boolean).join(' · ') || 'N/A'}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Transaction Reference</Typography>
                  <Typography variant="body2" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
                    {selectedTransaction.transactionReference || selectedTransaction.paymentReference || selectedTransaction.id}
                  </Typography>
                </Grid>

                <Grid item xs={12}>
                  <Divider sx={{ my: 1 }} />
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 1 }}>
                    <CreditCardIcon color="primary" fontSize="small" />
                    <Typography variant="subtitle2" sx={{ fontWeight: 700, color: '#1976d2' }}>
                      Payment Card Details (PCI-DSS Safe Metadata)
                    </Typography>
                  </Box>
                </Grid>

                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Card Type &amp; Funding</Typography>
                  <Typography variant="body1">{getCardTypeLabel(selectedTransaction)}</Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Issuing Bank</Typography>
                  <Typography variant="body1" sx={{ fontWeight: 600 }}>
                    {selectedTransaction.cardIssuer || 'N/A'}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Masked Card Number</Typography>
                  <Typography variant="body1" sx={{ fontFamily: 'monospace' }}>
                    {getMaskedCardLabel(selectedTransaction)}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Card Expiry</Typography>
                  <Typography variant="body1">{selectedTransaction.cardExpiry || 'N/A'}</Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Cardholder Name</Typography>
                  <Typography variant="body1">{selectedTransaction.cardholderName || 'N/A'}</Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="caption" color="text.secondary">Card Brand</Typography>
                  <Typography variant="body1">{selectedTransaction.cardBrand || 'N/A'}</Typography>
                </Grid>

                {selectedTransaction.errorMessage && (
                  <Grid item xs={12}>
                    <Typography variant="caption" color="error">Gateway Error</Typography>
                    <Typography variant="body2" color="error">
                      {selectedTransaction.errorMessage}
                    </Typography>
                  </Grid>
                )}
              </Grid>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={handleDetailsDialogClose} sx={{ fontWeight: 500 }}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default Transactions;
