package com.ticket.ticket_booking_system.dto.response;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.UUID;

import com.ticket.ticket_booking_system.entity.Booking;
import com.ticket.ticket_booking_system.entity.Transaction;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Admin-facing transaction DTO containing booking/customer summary and PCI-safe card metadata.
 * Raw payment gateway payloads are intentionally excluded.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AdminTransactionResponse {

    private UUID id;
    private UUID transactionId;
    private String transactionReference;
    private String paymentReference;
    private String type;
    private String status;
    private BigDecimal amount;
    private String paymentMethod;
    private LocalDateTime createdAt;
    private LocalDateTime transactionDate;
    private LocalDateTime updatedAt;
    private String errorMessage;

    // Booking & customer summary
    private UUID bookingId;
    private String bookingReference;
    private String eventName;
    private String customerName;
    private String customerEmail;
    private String customerNic;

    // PCI-DSS SAQ-A safe card metadata
    private String cardScheme;
    private String cardBrand;
    private String cardFundingMethod;
    private String cardIssuer;
    private String cardMaskedNumber;
    private String cardLast4;
    private String cardExpiry;
    private String cardholderName;

    public static AdminTransactionResponse from(Transaction tx) {
        Booking booking = tx.getBooking();
        String customerName = null;
        String customerEmail = null;
        String customerNic = null;
        String eventName = null;
        UUID bookingId = null;
        String bookingReference = null;

        if (booking != null) {
            bookingId = booking.getBookingId();
            bookingReference = booking.getBookingReference();
            customerNic = booking.getCustomerNic();
            if (booking.getEvent() != null) {
                eventName = booking.getEvent().getName();
            }
            if (booking.getUser() != null) {
                String first = booking.getUser().getFirstName() != null ? booking.getUser().getFirstName().trim() : "";
                String last = booking.getUser().getLastName() != null ? booking.getUser().getLastName().trim() : "";
                String full = (first + " " + last).trim();
                customerName = full.isEmpty() ? booking.getUser().getEmail() : full;
                customerEmail = booking.getUser().getEmail();
            }
        }

        return AdminTransactionResponse.builder()
                .id(tx.getTransactionId())
                .transactionId(tx.getTransactionId())
                .transactionReference(tx.getTransactionReference())
                .paymentReference(tx.getTransactionReference())
                .type(tx.getType() != null ? tx.getType().name() : null)
                .status(tx.getStatus() != null ? tx.getStatus().name() : null)
                .amount(tx.getAmount())
                .paymentMethod(tx.getPaymentMethod())
                .createdAt(tx.getCreatedAt())
                .transactionDate(tx.getCreatedAt())
                .updatedAt(tx.getUpdatedAt())
                .errorMessage(tx.getErrorMessage())
                .bookingId(bookingId)
                .bookingReference(bookingReference)
                .eventName(eventName)
                .customerName(customerName)
                .customerEmail(customerEmail)
                .customerNic(customerNic)
                .cardScheme(tx.getCardScheme())
                .cardBrand(tx.getCardBrand())
                .cardFundingMethod(tx.getCardFundingMethod())
                .cardIssuer(tx.getCardIssuer())
                .cardMaskedNumber(tx.getCardMaskedNumber())
                .cardLast4(tx.getCardLast4())
                .cardExpiry(tx.getCardExpiry())
                .cardholderName(tx.getCardholderName())
                .build();
    }
}
