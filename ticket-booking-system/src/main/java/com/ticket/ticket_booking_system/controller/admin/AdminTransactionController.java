package com.ticket.ticket_booking_system.controller.admin;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.ticket.ticket_booking_system.dto.response.AdminTransactionResponse;
import com.ticket.ticket_booking_system.entity.Transaction;
import com.ticket.ticket_booking_system.repository.TransactionRepository;
import com.ticket.ticket_booking_system.service.MPGSPaymentService;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@RestController
@RequestMapping("/api/admin/transactions")
@PreAuthorize("hasAnyRole('ADMIN', 'SUPER_ADMIN') or hasAnyAuthority('ADMIN', 'SUPER_ADMIN', 'ROLE_ADMIN', 'ROLE_SUPER_ADMIN')")
@RequiredArgsConstructor
@Slf4j
public class AdminTransactionController {

    private final TransactionRepository transactionRepository;
    private final MPGSPaymentService mpgsPaymentService;

    @GetMapping
    @Transactional(readOnly = true)
    public ResponseEntity<List<AdminTransactionResponse>> getAllTransactions(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String type) {
        List<Transaction> transactions = transactionRepository.findAllWithBookingDetailsOrderByCreatedAtDesc();

        List<AdminTransactionResponse> response = transactions.stream()
                .filter(t -> status == null || status.isBlank()
                        || (t.getStatus() != null && t.getStatus().name().equalsIgnoreCase(status)))
                .filter(t -> type == null || type.isBlank()
                        || (t.getType() != null && t.getType().name().equalsIgnoreCase(type)))
                .map(AdminTransactionResponse::from)
                .collect(Collectors.toList());

        return ResponseEntity.ok(response);
    }

    @GetMapping("/{transactionId}")
    @Transactional(readOnly = true)
    public ResponseEntity<AdminTransactionResponse> getTransactionById(@PathVariable UUID transactionId) {
        return transactionRepository.findByIdWithBookingDetails(transactionId)
                .map(AdminTransactionResponse::from)
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    @GetMapping("/by-booking/{bookingId}")
    @Transactional(readOnly = true)
    public ResponseEntity<List<AdminTransactionResponse>> getTransactionsByBooking(@PathVariable UUID bookingId) {
        List<AdminTransactionResponse> response = transactionRepository.findByBookingIdWithDetails(bookingId)
                .stream()
                .map(AdminTransactionResponse::from)
                .collect(Collectors.toList());
        return ResponseEntity.ok(response);
    }

    @GetMapping("/by-date")
    @Transactional(readOnly = true)
    public ResponseEntity<List<AdminTransactionResponse>> getTransactionsByDateRange(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime startDate,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime endDate) {
        List<AdminTransactionResponse> response = transactionRepository.findByDateRangeWithDetails(startDate, endDate)
                .stream()
                .map(AdminTransactionResponse::from)
                .collect(Collectors.toList());
        return ResponseEntity.ok(response);
    }

    /**
     * Backfill missing PCI-safe card metadata from MPGS for historical SUCCESS payment transactions.
     */
    @PostMapping("/sync-card-details")
    public ResponseEntity<Map<String, Object>> syncCardDetails(
            @RequestParam(defaultValue = "50") int limit) {
        Map<String, Object> summary = mpgsPaymentService.syncMissingCardDetails(limit);
        return ResponseEntity.ok(summary);
    }
}
