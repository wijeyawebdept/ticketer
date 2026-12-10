package com.ticket.ticket_booking_system.dto.response;

import java.math.BigDecimal;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Internal DTO wrapping MPGS API payment result
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class MPGSPaymentResult {

    /**
     * Whether the payment was successful
     */
    private boolean success;

    /**
     * MPGS result indicator (e.g., "SUCCESS", "FAILURE")
     */
    private String resultIndicator;

    /**
     * MPGS session version
     */
    private String sessionVersion;

    /**
     * Order ID from MPGS
     */
    private String orderId;

    /**
     * Transaction ID from MPGS
     */
    private String transactionId;

    /**
     * Payment amount
     */
    private BigDecimal amount;

    /**
     * Currency
     */
    private String currency;

    /**
     * Gateway code (e.g., "APPROVED", "DECLINED")
     */
    private String gatewayCode;

    /**
     * Error message if payment failed
     */
    private String errorMessage;

    /**
     * Raw JSON response from MPGS for auditing
     */
    private String rawResponse;

    /**
     * Card type/scheme used (e.g., "VISA", "MASTERCARD", "AMEX")
     */
    private String cardType;

    /**
     * Card brand returned by MPGS (e.g., "VISA", "MASTERCARD")
     */
    private String cardBrand;

    /**
     * Card funding method (e.g., "CREDIT", "DEBIT")
     */
    private String cardFundingMethod;

    /**
     * Issuing bank name returned by MPGS (e.g., "COMMERCIAL BANK OF CEYLON PLC")
     */
    private String cardIssuer;

    /**
     * Masked card number returned by MPGS (BIN + last 4, e.g., "411111xxxxxx1111")
     */
    private String cardMaskedNumber;

    /**
     * Last 4 digits of card number
     */
    private String cardLast4;

    /**
     * Card expiry in MM/YY format
     */
    private String cardExpiry;

    /**
     * Cardholder name if provided on the gateway
     */
    private String cardholderName;
}
