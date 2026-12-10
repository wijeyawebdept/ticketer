package com.ticket.ticket_booking_system.entity;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.UUID;

import org.hibernate.annotations.UuidGenerator;

import com.fasterxml.jackson.annotation.JsonIgnore;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
@Entity
@Table(name = "transactions")
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class Transaction {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "transaction_id")
    private UUID transactionId;

    @JsonIgnore
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "booking_id", nullable = true)
    private Booking booking;

    @Column(nullable = false, unique = true, length = 50)
    private String transactionReference;

    @Column(nullable = false)
    private BigDecimal amount;

    @Enumerated(EnumType.STRING)
    @Column(name = "type", nullable = false)
    private TransactionType type;

    @Column(name = "transaction_type", length = 255)
    private String transactionType;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private TransactionStatus status;

    @Column(nullable = false)
    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;

    @Column(name = "payment_gateway_response", columnDefinition = "TEXT")
    private String paymentGatewayResponse;

    @Column(name = "user_id")
    private UUID userId;

    @Column(name = "payment_method", length = 50)
    private String paymentMethod;

    @Column(name = "error_message", columnDefinition = "TEXT")
    private String errorMessage;

    // PCI-DSS SAQ-A safe card metadata returned by MPGS (never store full PAN or CVV)
    @Column(name = "card_scheme", length = 30)
    private String cardScheme;

    @Column(name = "card_brand", length = 50)
    private String cardBrand;

    @Column(name = "card_funding_method", length = 30)
    private String cardFundingMethod;

    @Column(name = "card_issuer", length = 150)
    private String cardIssuer;

    @Column(name = "card_masked_number", length = 30)
    private String cardMaskedNumber;

    @Column(name = "card_last4", length = 10)
    private String cardLast4;

    @Column(name = "card_expiry", length = 10)
    private String cardExpiry;

    @Column(name = "cardholder_name", length = 150)
    private String cardholderName;

    @PrePersist
    protected void onCreate() {
        createdAt = LocalDateTime.now();
    }

    @PreUpdate
    protected void onUpdate() {
        updatedAt = LocalDateTime.now();
    }

    public enum TransactionType {
        PAYMENT, REFUND, CHARGEBACK, PAYOUT
    }

    public enum TransactionStatus {
        PENDING, SUCCESS, FAILED, CANCELLED
    }
    
    // Add compatibility methods to support existing code
    public UUID getId() {
        return transactionId;
    }
    
    public void setId(UUID id) {
        this.transactionId = id;
    }
    
    // Additional methods needed as shown in compilation errors
    public LocalDateTime getCreatedAt() {
        return createdAt;
    }
    
    public TransactionType getType() {
        return type;
    }
    
    public TransactionStatus getStatus() {
        return status;
    }
    
    public BigDecimal getAmount() {
        return amount;
    }
}