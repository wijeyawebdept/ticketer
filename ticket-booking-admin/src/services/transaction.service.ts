import api from './api';
import { Transaction, TransactionStatus } from '../types';

class TransactionService {
  async getAllTransactions(): Promise<Transaction[]> {
    const response = await api.get<Transaction[]>('/api/admin/transactions');
    return response.data;
  }

  async getTransactionById(id: string): Promise<Transaction> {
    const response = await api.get<Transaction>(`/api/admin/transactions/${id}`);
    return response.data;
  }

  async changeTransactionStatus(id: string, status: TransactionStatus): Promise<Transaction> {
    const response = await api.patch<Transaction>(`/api/admin/transactions/${id}/status`, { status });
    return response.data;
  }

  async getTransactionsForBooking(bookingId: string): Promise<Transaction[]> {
    const response = await api.get<Transaction[]>(`/api/admin/transactions/by-booking/${bookingId}`);
    return response.data;
  }

  async getTransactionsByDateRange(startDate: string, endDate: string): Promise<Transaction[]> {
    const response = await api.get<Transaction[]>(
      `/api/admin/transactions/by-date?startDate=${startDate}&endDate=${endDate}`
    );
    return response.data;
  }

  async syncMissingCardDetails(limit: number = 50): Promise<{
    synced: number;
    skipped: number;
    failed: number;
    remaining: number;
    totalCandidates: number;
  }> {
    const response = await api.post<{
      synced: number;
      skipped: number;
      failed: number;
      remaining: number;
      totalCandidates: number;
    }>(`/api/admin/transactions/sync-card-details?limit=${limit}`);
    return response.data;
  }
}

const transactionService = new TransactionService();
export default transactionService;
