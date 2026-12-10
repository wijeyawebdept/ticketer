package com.ticket.ticket_booking_system.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.reactive.function.client.WebClientResponseException;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ticket.ticket_booking_system.config.MPGSConfig;
import com.ticket.ticket_booking_system.dto.response.MPGSPaymentResult;
import com.ticket.ticket_booking_system.dto.response.MPGSSessionResponse;
import com.ticket.ticket_booking_system.entity.Booking;
import com.ticket.ticket_booking_system.entity.Transaction;
import com.ticket.ticket_booking_system.repository.BookingRepository;
import com.ticket.ticket_booking_system.repository.TransactionRepository;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import reactor.util.retry.Retry;

/**
 * Service for MPGS (Mastercard Payment Gateway Services) integration
 * Handles session creation, payment verification, refunds, and webhooks
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class MPGSPaymentService {

    private final MPGSConfig mpgsConfig;
    private final RestTemplate restTemplate;
    private final WebClient.Builder webClientBuilder;
    private final ObjectMapper objectMapper;
    private final BookingRepository bookingRepository;
    private final TransactionRepository transactionRepository;

    public MPGSSessionResponse createCheckoutSession(
            UUID bookingId,
            BigDecimal amount,
            String currency,
            String returnUrl,
            String cancelUrl
    ) {
        String endpoint = mpgsConfig.getApiEndpoint("/session");

        String orderId = bookingId.toString();
        String currencyStr = currency != null ? currency : mpgsConfig.getCurrency();
        int decimalPlaces = "JPY".equalsIgnoreCase(currencyStr) ? 0 : 2;
        String amountStr = amount.setScale(decimalPlaces, RoundingMode.HALF_UP).toPlainString();

        // MPGS Hosted Checkout v67+: Initiate Checkout API
        // All order details must be sent during session creation
        Map<String, Object> order = new HashMap<>();
        order.put("id", orderId);
        order.put("amount", amountStr);
        order.put("currency", currencyStr);
        order.put("description", "Event ticket booking");

        Map<String, Object> interaction = new HashMap<>();
        interaction.put("operation", "PURCHASE");
        interaction.put("returnUrl", returnUrl);
        interaction.put("cancelUrl", cancelUrl);
        
        Map<String, Object> merchant = new HashMap<>();
        merchant.put("name", "Ticketer.lk");
        interaction.put("merchant", merchant);

        Map<String, Object> sessionRequest = new HashMap<>();
        sessionRequest.put("apiOperation", "INITIATE_CHECKOUT");
        sessionRequest.put("order", order);
        sessionRequest.put("interaction", interaction);

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Authorization", mpgsConfig.getBasicAuthHeader());

        log.info("Creating MPGS checkout session: endpoint={}, orderId={}, amount={}, currency={}",
                endpoint, orderId, amountStr, currencyStr);
        log.debug("MPGS session request: {}", sessionRequest);

        try {
            ResponseEntity<String> response = restTemplate.exchange(
                    endpoint,
                    HttpMethod.POST,
                    new HttpEntity<Map<String, Object>>(sessionRequest, headers),
                    String.class
            );

            if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
                throw new RuntimeException("MPGS session creation failed. Status=" + response.getStatusCode());
            }

            String responseBody = response.getBody();
            log.debug("MPGS session response: {}", responseBody);
            
            JsonNode responseJson = objectMapper.readTree(responseBody);
            
            if (!responseJson.has("session") || !responseJson.get("session").has("id")) {
                throw new RuntimeException("MPGS response missing session.id: " + responseBody);
            }

            String sessionId = responseJson.get("session").get("id").asText();

            // successIndicator is used to verify the payment after redirect (compare with resultIndicator)
            String successIndicator = responseJson.has("successIndicator")
                    ? responseJson.get("successIndicator").asText()
                    : null;

            return MPGSSessionResponse.builder()
                    .sessionId(sessionId)
                    .merchantId(mpgsConfig.getMerchantId())
                    .checkoutScriptUrl(mpgsConfig.getCheckoutScriptUrl())
                    .amount(amount)
                    .currency(currency != null ? currency : mpgsConfig.getCurrency())
                    .bookingId(bookingId)
                    .orderReference(bookingId.toString())
                    .successUrl(returnUrl)
                    .cancelUrl(cancelUrl)
                    .successIndicator(successIndicator)
                    .build();

        } catch (org.springframework.web.client.HttpClientErrorException e) {
            String errorBody = e.getResponseBodyAsString();
            log.error("MPGS rejected the request: Status={}, Body={}", e.getStatusCode(), errorBody);
            
            try {
                JsonNode errorJson = objectMapper.readTree(errorBody);
                String errorMessage = "MPGS Error: ";
                
                if (errorJson.has("error")) {
                    JsonNode error = errorJson.get("error");
                    if (error.has("explanation")) {
                        errorMessage += error.get("explanation").asText();
                    } else if (error.has("cause")) {
                        errorMessage += error.get("cause").asText();
                    } else {
                        errorMessage += errorBody;
                    }
                } else {
                    errorMessage += errorBody;
                }
                
                throw new RuntimeException(errorMessage, e);
            } catch (Exception parseEx) {
                throw new RuntimeException("MPGS Error: " + errorBody, e);
            }
        } catch (Exception e) {
            log.error("Unexpected error creating MPGS session", e);
            throw new RuntimeException("Failed to create payment session: " + e.getMessage(), e);
        }
    }

    /**
     * Verify payment result from MPGS after checkout completion
     */
    public MPGSPaymentResult verifyPayment(String sessionId) {
        log.info("Verifying payment for MPGS session: {}", sessionId);

        try {
            String endpoint = mpgsConfig.getApiEndpoint("/session/" + sessionId);

            WebClient webClient = webClientBuilder
                    .defaultHeader(HttpHeaders.AUTHORIZATION, mpgsConfig.getBasicAuthHeader())
                    .build();

            String responseBody = webClient.get()
                    .uri(endpoint)
                    .retrieve()
                    .bodyToMono(String.class)
                    .retryWhen(Retry.backoff(3, Duration.ofSeconds(2))
                            .maxBackoff(Duration.ofSeconds(10))
                            .filter(this::isRetryableException))
                    .block();

            JsonNode responseJson = objectMapper.readTree(responseBody);
            JsonNode session = responseJson.path("session");
            JsonNode order = responseJson.has("order") ? responseJson.get("order") : null;

            String updateStatus = session.has("updateStatus") ? session.get("updateStatus").asText() : "UNKNOWN";

            boolean isSuccess = false;
            String gatewayCode = "";
            String errorMessage = "";
            CardMetadata cardMeta = new CardMetadata();

            if (order != null && !order.isMissingNode()) {
                String orderStatus = order.has("status") ? order.get("status").asText() : "";
                gatewayCode = orderStatus;

                // Most gateways: CAPTURED / APPROVED indicates success
                isSuccess = "CAPTURED".equalsIgnoreCase(orderStatus)
                        || "APPROVED".equalsIgnoreCase(orderStatus)
                        || "SUCCESS".equalsIgnoreCase(orderStatus);

                cardMeta = extractCardMetadata(responseJson, order);

                if (order.has("transaction") && order.get("transaction").isArray() && order.get("transaction").size() > 0) {
                    JsonNode tx = order.get("transaction").get(order.get("transaction").size() - 1);
                    if (tx.has("gatewayCode")) {
                        gatewayCode = tx.get("gatewayCode").asText();
                    }
                }

                if (!isSuccess && order.has("error")) {
                    JsonNode err = order.get("error");
                    if (err.has("explanation")) errorMessage = err.get("explanation").asText();
                    else if (err.has("cause")) errorMessage = err.get("cause").asText();
                }
            } else {
                errorMessage = "Payment was not completed";
            }

            String orderId = (order != null && order.has("id")) ? order.get("id").asText() : "";
            String transactionId = sessionId;

            BigDecimal amount = (order != null && order.has("amount"))
                    ? new BigDecimal(order.get("amount").asText())
                    : BigDecimal.ZERO;

            String currency = (order != null && order.has("currency"))
                    ? order.get("currency").asText()
                    : mpgsConfig.getCurrency();

            log.info("Payment verification result: SessionID={}, Success={}, GatewayCode={}, OrderID={}, Card={} ({})",
                    sessionId, isSuccess, gatewayCode, orderId, cardMeta.scheme, cardMeta.issuer);

            return MPGSPaymentResult.builder()
                    .success(isSuccess)
                    .resultIndicator(updateStatus)
                    .sessionVersion(session.path("version").asText("1"))
                    .orderId(orderId)
                    .transactionId(transactionId)
                    .amount(amount)
                    .currency(currency)
                    .gatewayCode(gatewayCode)
                    .errorMessage(errorMessage)
                    .rawResponse(responseBody)
                    .cardType(cardMeta.scheme)
                    .cardBrand(cardMeta.brand)
                    .cardFundingMethod(cardMeta.fundingMethod)
                    .cardIssuer(cardMeta.issuer)
                    .cardMaskedNumber(cardMeta.maskedNumber)
                    .cardLast4(cardMeta.last4)
                    .cardExpiry(cardMeta.expiry)
                    .cardholderName(cardMeta.cardholderName)
                    .build();

        } catch (WebClientResponseException e) {
            log.error("MPGS API error while verifying payment: Status={}, Body={}",
                    e.getStatusCode(), e.getResponseBodyAsString(), e);
            throw new RuntimeException("Failed to verify payment: " + e.getResponseBodyAsString(), e);
        } catch (Exception e) {
            log.error("Unexpected error verifying payment", e);
            throw new RuntimeException("Failed to verify payment", e);
        }
    }

    /**
     * Verify payment result from MPGS using the Order ID (= booking UUID).
     * This is the correct approach for Hosted Checkout v67+: after redirect,
     * query GET /order/{orderId} to retrieve the real payment outcome.
     */
    public MPGSPaymentResult verifyPaymentByOrder(String orderId) {
        log.info("Verifying payment for MPGS order: {}", orderId);

        try {
            String endpoint = mpgsConfig.getApiEndpoint("/order/" + orderId);

            WebClient webClient = webClientBuilder
                    .defaultHeader(HttpHeaders.AUTHORIZATION, mpgsConfig.getBasicAuthHeader())
                    .build();

            String responseBody = webClient.get()
                    .uri(endpoint)
                    .retrieve()
                    .bodyToMono(String.class)
                    .retryWhen(Retry.backoff(3, Duration.ofSeconds(2))
                            .maxBackoff(Duration.ofSeconds(10))
                            .filter(this::isRetryableException))
                    .block();

            JsonNode responseJson = objectMapper.readTree(responseBody);
            // MPGS GET /order/{id} may return the order at root or wrapped under "order"
            JsonNode order = responseJson.has("order") ? responseJson.get("order") : responseJson;

            String orderStatus = order.has("status") ? order.get("status").asText() : "";
            String gatewayCode = orderStatus;
            String errorMessage = "";
            CardMetadata cardMeta = extractCardMetadata(responseJson, order);

            boolean isSuccess = "CAPTURED".equalsIgnoreCase(orderStatus)
                    || "APPROVED".equalsIgnoreCase(orderStatus)
                    || "SUCCESS".equalsIgnoreCase(orderStatus);

            if (order.has("transaction") && order.get("transaction").isArray() && order.get("transaction").size() > 0) {
                for (JsonNode tx : order.get("transaction")) {
                    if (tx.has("gatewayCode")) {
                        gatewayCode = tx.get("gatewayCode").asText();
                        isSuccess = isSuccess || "APPROVED".equalsIgnoreCase(gatewayCode);
                    }
                }
            }

            if (!isSuccess && order.has("error")) {
                JsonNode err = order.get("error");
                if (err.has("explanation")) errorMessage = err.get("explanation").asText();
                else if (err.has("cause")) errorMessage = err.get("cause").asText();
            }

            BigDecimal amount = order.has("amount")
                    ? new BigDecimal(order.get("amount").asText())
                    : BigDecimal.ZERO;
            String currency = order.has("currency")
                    ? order.get("currency").asText()
                    : mpgsConfig.getCurrency();

            log.info("Order verification result: OrderID={}, Status={}, GatewayCode={}, Success={}, Card={} ({})",
                    orderId, orderStatus, gatewayCode, isSuccess, cardMeta.scheme, cardMeta.issuer);

            return MPGSPaymentResult.builder()
                    .success(isSuccess)
                    .resultIndicator(orderStatus)
                    .sessionVersion("1")
                    .orderId(orderId)
                    .transactionId(orderId)
                    .amount(amount)
                    .currency(currency)
                    .gatewayCode(gatewayCode)
                    .errorMessage(errorMessage)
                    .rawResponse(responseBody)
                    .cardType(cardMeta.scheme)
                    .cardBrand(cardMeta.brand)
                    .cardFundingMethod(cardMeta.fundingMethod)
                    .cardIssuer(cardMeta.issuer)
                    .cardMaskedNumber(cardMeta.maskedNumber)
                    .cardLast4(cardMeta.last4)
                    .cardExpiry(cardMeta.expiry)
                    .cardholderName(cardMeta.cardholderName)
                    .build();

        } catch (WebClientResponseException e) {
            log.error("MPGS API error while verifying order: Status={}, Body={}",
                    e.getStatusCode(), e.getResponseBodyAsString(), e);
            throw new RuntimeException("Failed to verify payment: " + e.getResponseBodyAsString(), e);
        } catch (Exception e) {
            log.error("Unexpected error verifying order", e);
            throw new RuntimeException("Failed to verify payment", e);
        }
    }

    /**
     * Process refund for a successful payment
     */
    @org.springframework.transaction.annotation.Transactional
    public Transaction processRefund(UUID bookingId, BigDecimal amount, String reason) {
        log.info("Processing refund for booking: {}, amount: {}, reason: {}",
                bookingId, amount, reason);

        try {
            Booking booking = bookingRepository.findById(bookingId)
                    .orElseThrow(() -> new RuntimeException("Booking not found: " + bookingId));

            Transaction originalTransaction = transactionRepository
                    .findByBooking_BookingIdAndTypeAndStatus(
                            bookingId,
                            Transaction.TransactionType.PAYMENT,
                            Transaction.TransactionStatus.SUCCESS
                    )
                    .stream()
                    .findFirst()
                    .orElseThrow(() -> new RuntimeException("No successful payment found for booking " + bookingId));

            BigDecimal refundAmount = amount != null ? amount : originalTransaction.getAmount();

            // Determine the correct orderId used in the initial payment
            String orderId = bookingId.toString(); // Default fallback for our system
            try {
                if (originalTransaction.getPaymentGatewayResponse() != null) {
                    JsonNode originalResponse = objectMapper.readTree(originalTransaction.getPaymentGatewayResponse());
                    if (originalResponse.has("id")) {
                        orderId = originalResponse.get("id").asText();
                    } else if (originalResponse.has("order") && originalResponse.get("order").has("id")) {
                        orderId = originalResponse.get("order").get("id").asText();
                    }
                }
            } catch (Exception e) {
                log.warn("Could not parse original gateway response, using bookingId as orderId: {}", e.getMessage());
            }

            String transactionId = UUID.randomUUID().toString().substring(0, 10).toUpperCase();

            Map<String, Object> refundRequest = new HashMap<>();
            refundRequest.put("apiOperation", "REFUND");

            Map<String, Object> transaction = new HashMap<>();
            transaction.put("amount", refundAmount.setScale(2, RoundingMode.HALF_UP).toPlainString());
            transaction.put("currency", mpgsConfig.getCurrency());
            refundRequest.put("transaction", transaction);

            String endpoint = mpgsConfig.getApiEndpoint("/order/" + orderId + "/transaction/" + transactionId);

            log.info("Sending refund request to MPGS: endpoint={}, orderId={}, amount={}", 
                    endpoint, orderId, refundAmount);
            log.debug("Refund Request Body: {}", refundRequest);

            WebClient webClient = webClientBuilder
                    .defaultHeader(HttpHeaders.AUTHORIZATION, mpgsConfig.getBasicAuthHeader())
                    .defaultHeader(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                    .build();

            String responseBody;
            try {
                responseBody = webClient.put()
                        .uri(endpoint)
                        .bodyValue(refundRequest)
                        .retrieve()
                        .bodyToMono(String.class)
                        .block();
                log.info("MPGS Refund Response: {}", responseBody);
            } catch (WebClientResponseException e) {
                responseBody = e.getResponseBodyAsString();
                log.error("MPGS Refund API error: Status={}, Body={}", e.getStatusCode(), responseBody);
                throw new RuntimeException("MPGS Refund Error: " + responseBody, e);
            }

            JsonNode responseJson = objectMapper.readTree(responseBody);
            
            // Check for success in multiple ways (gateway responses vary)
            String result = responseJson.path("result").asText("UNKNOWN");
            String responseStatus = responseJson.path("response").path("gatewayCode").asText("");
            
            boolean refundSuccess = "SUCCESS".equalsIgnoreCase(result) || "APPROVED".equalsIgnoreCase(responseStatus);

            Transaction refundTransaction = Transaction.builder()
                    .booking(booking)
                    .userId(booking.getUser() != null ? booking.getUser().getUserId() : null)
                    .paymentMethod("MPGS")
                    .transactionReference("REFUND-" + transactionId)
                    .amount(refundAmount)
                    .type(Transaction.TransactionType.REFUND)
                    .status(refundSuccess ? Transaction.TransactionStatus.SUCCESS : Transaction.TransactionStatus.FAILED)
                    .paymentGatewayResponse(responseBody)
                    .build();

            refundTransaction = transactionRepository.save(refundTransaction);

            if (!refundSuccess) {
                String explanation = responseJson.path("response").path("explanation").asText("");
                if (explanation.isEmpty()) {
                    explanation = responseJson.path("error").path("explanation").asText("Unknown gateway error");
                }
                throw new RuntimeException("Refund rejected by gateway: " + explanation);
            }

            return refundTransaction;

        } catch (RuntimeException e) {
            log.error("Refund processing failed: {}", e.getMessage());
            throw e;
        } catch (Exception e) {
            log.error("Unexpected error processing refund", e);
            throw new RuntimeException("Unexpected refund error: " + e.getMessage(), e);
        }
    }

    public void processWebhook(String payload, String signature) {
        log.info("Processing MPGS webhook");

        try {
            if (!verifyWebhookSignature(payload, signature)) {
                log.warn("Invalid webhook signature - potential spoofing attempt");
                throw new SecurityException("Invalid webhook signature");
            }

            JsonNode webhookData = objectMapper.readTree(payload);

            String sessionId = webhookData.has("sessionId") ? webhookData.get("sessionId").asText() : null;

            if (sessionId != null) {
                MPGSPaymentResult result = verifyPayment(sessionId);

                Transaction transaction = transactionRepository
                        .findByTransactionReference(sessionId)
                        .orElse(null);

                if (transaction != null) {
                    transaction.setStatus(result.isSuccess()
                            ? Transaction.TransactionStatus.SUCCESS
                            : Transaction.TransactionStatus.FAILED);
                    transaction.setPaymentGatewayResponse(result.getRawResponse());
                    applyCardMetadataToTransaction(transaction, result);
                    transactionRepository.save(transaction);

                    log.info("Transaction updated via webhook: TransactionID={}, Status={}",
                            transaction.getTransactionId(), transaction.getStatus());
                }
            }

        } catch (Exception e) {
            log.error("Error processing webhook", e);
            throw new RuntimeException("Webhook processing failed", e);
        }
    }

    private boolean verifyWebhookSignature(String payload, String signature) {
        try {
            if (signature == null || signature.isEmpty()) {
                log.warn("Missing webhook signature");
                return false;
            }

            Mac mac = Mac.getInstance("HmacSHA256");
            SecretKeySpec secretKey = new SecretKeySpec(
                    mpgsConfig.getWebhookSecret().getBytes(StandardCharsets.UTF_8),
                    "HmacSHA256"
            );
            mac.init(secretKey);

            byte[] hash = mac.doFinal(payload.getBytes(StandardCharsets.UTF_8));
            String expectedSignature = java.util.Base64.getEncoder().encodeToString(hash);

            return MessageDigest.isEqual(
                    signature.getBytes(StandardCharsets.UTF_8),
                    expectedSignature.getBytes(StandardCharsets.UTF_8)
            );
        } catch (Exception e) {
            log.error("Webhook signature verification failed", e);
            return false;
        }
    }

    private boolean isRetryableException(Throwable throwable) {
        if (throwable instanceof WebClientResponseException) {
            WebClientResponseException ex = (WebClientResponseException) throwable;
            int statusCode = ex.getStatusCode().value();
            return statusCode >= 500 || statusCode == 429;
        }
        return false;
    }

    private static class CardMetadata {
        String scheme;
        String brand;
        String fundingMethod;
        String issuer;
        String maskedNumber;
        String last4;
        String expiry;
        String cardholderName;
    }

    /**
     * Extract PCI-DSS SAQ-A safe card metadata from MPGS order/session JSON.
     * Checks root sourceOfFunds, order.sourceOfFunds, and all order.transaction[] entries.
     * Never reads or stores CVV or unmasked full PANs.
     */
    private CardMetadata extractCardMetadata(JsonNode root, JsonNode order) {
        CardMetadata meta = new CardMetadata();
        populateFromSourceOfFunds(meta, root != null ? root.path("sourceOfFunds") : null);
        if (order != null && !order.isMissingNode()) {
            populateFromSourceOfFunds(meta, order.path("sourceOfFunds"));
            JsonNode transactions = order.path("transaction");
            if (transactions.isArray()) {
                for (JsonNode tx : transactions) {
                    populateFromSourceOfFunds(meta, tx.path("sourceOfFunds"));
                }
            }
        }
        return meta;
    }

    private void populateFromSourceOfFunds(CardMetadata meta, JsonNode sof) {
        if (sof == null || sof.isMissingNode()) return;
        JsonNode card = sof.path("provided").path("card");
        if (card.isMissingNode()) return;

        String scheme = textOrNull(card, "scheme");
        String brand = textOrNull(card, "brand");
        String fundingMethod = textOrNull(card, "fundingMethod");
        String issuer = textOrNull(card, "issuer");
        String number = textOrNull(card, "number");
        String nameOnCard = textOrNull(card, "nameOnCard");

        if (scheme != null) meta.scheme = scheme;
        if (brand != null) {
            meta.brand = brand;
            if (meta.scheme == null) meta.scheme = brand;
        }
        if (fundingMethod != null) meta.fundingMethod = fundingMethod;
        if (issuer != null) meta.issuer = issuer;
        if (nameOnCard != null) meta.cardholderName = nameOnCard;

        if (number != null) {
            meta.maskedNumber = ensureMaskedPan(number);
            String digitsOnly = number.replaceAll("[^0-9]", "");
            if (digitsOnly.length() >= 4) {
                meta.last4 = digitsOnly.substring(digitsOnly.length() - 4);
            }
        }

        JsonNode expiry = card.path("expiry");
        if (!expiry.isMissingNode()) {
            String month = textOrNull(expiry, "month");
            String year = textOrNull(expiry, "year");
            if (month != null && year != null) {
                String paddedMonth = month.length() == 1 ? "0" + month : month;
                String shortYear = year.length() == 4 ? year.substring(2) : year;
                meta.expiry = paddedMonth + "/" + shortYear;
            }
        }
    }

    /**
     * Defensively ensure any card number stored is strictly masked (max first 6 BIN + last 4).
     */
    private String ensureMaskedPan(String rawNumber) {
        if (rawNumber == null) return null;
        String trimmed = rawNumber.trim();
        if (trimmed.contains("x") || trimmed.contains("X") || trimmed.contains("*")) {
            return trimmed;
        }
        String digits = trimmed.replaceAll("[^0-9]", "");
        if (digits.length() >= 12) {
            String bin = digits.substring(0, 6);
            String last4 = digits.substring(digits.length() - 4);
            String maskedMiddle = "x".repeat(digits.length() - 10);
            return bin + maskedMiddle + last4;
        }
        return trimmed;
    }

    private String textOrNull(JsonNode node, String field) {
        if (node == null || !node.has(field) || node.get(field).isNull()) return null;
        String val = node.get(field).asText("").trim();
        return val.isEmpty() ? null : val;
    }

    /**
     * Extract PCI-safe card metadata from a previously stored raw MPGS JSON payload without making any HTTP call.
     */
    public MPGSPaymentResult extractCardMetadataFromRawJson(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            return null;
        }
        try {
            JsonNode root = objectMapper.readTree(rawJson);
            JsonNode order = root.has("order") ? root.get("order") : root;
            CardMetadata meta = extractCardMetadata(root, order);
            if (meta.scheme == null && meta.brand == null && meta.issuer == null
                    && meta.maskedNumber == null && meta.last4 == null && meta.expiry == null) {
                return null;
            }
            return MPGSPaymentResult.builder()
                    .cardType(meta.scheme)
                    .cardBrand(meta.brand)
                    .cardFundingMethod(meta.fundingMethod)
                    .cardIssuer(meta.issuer)
                    .cardMaskedNumber(meta.maskedNumber)
                    .cardLast4(meta.last4)
                    .cardExpiry(meta.expiry)
                    .cardholderName(meta.cardholderName)
                    .build();
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Backfill missing PCI-safe card metadata on historical SUCCESS payment transactions.
     * Checks stored payment_gateway_response first, then queries MPGS GET /order/{orderId}.
     */
    public Map<String, Object> syncMissingCardDetails(int maxCount) {
        int limit = Math.min(Math.max(maxCount, 1), 100);
        List<Transaction> successfulPayments = transactionRepository.findByStatusAndTypeWithBookingOrderByCreatedAtDesc(
                Transaction.TransactionStatus.SUCCESS,
                Transaction.TransactionType.PAYMENT
        );

        List<Transaction> missing = successfulPayments.stream()
                .filter(t -> t.getCardScheme() == null
                        && t.getCardMaskedNumber() == null
                        && t.getCardLast4() == null
                        && t.getCardIssuer() == null)
                .toList();

        int totalCandidates = missing.size();
        List<Transaction> batch = missing.stream().limit(limit).toList();

        int synced = 0;
        int skipped = 0;
        int failed = 0;

        for (Transaction tx : batch) {
            try {
                MPGSPaymentResult cardResult = extractCardMetadataFromRawJson(tx.getPaymentGatewayResponse());

                if (cardResult == null) {
                    String orderId = resolveOrderIdForTransaction(tx);
                    if (orderId != null && !orderId.isBlank()) {
                        cardResult = verifyPaymentByOrder(orderId);
                    }
                }

                boolean hasCardData = cardResult != null && (
                        (cardResult.getCardType() != null && !cardResult.getCardType().isBlank())
                        || (cardResult.getCardBrand() != null && !cardResult.getCardBrand().isBlank())
                        || (cardResult.getCardIssuer() != null && !cardResult.getCardIssuer().isBlank())
                        || (cardResult.getCardMaskedNumber() != null && !cardResult.getCardMaskedNumber().isBlank())
                        || (cardResult.getCardLast4() != null && !cardResult.getCardLast4().isBlank())
                        || (cardResult.getCardExpiry() != null && !cardResult.getCardExpiry().isBlank())
                );

                if (hasCardData) {
                    applyCardMetadataToTransaction(tx, cardResult);
                    transactionRepository.save(tx);
                    synced++;
                } else {
                    skipped++;
                }
            } catch (Exception e) {
                failed++;
                log.warn("Failed to sync card metadata for transaction {}: {}", tx.getTransactionId(), e.getMessage());
            }
        }

        int remaining = Math.max(0, totalCandidates - batch.size());
        Map<String, Object> summary = new HashMap<>();
        summary.put("synced", synced);
        summary.put("skipped", skipped);
        summary.put("failed", failed);
        summary.put("remaining", remaining);
        summary.put("totalCandidates", totalCandidates);
        log.info("Card metadata sync finished: synced={}, skipped={}, failed={}, remaining={}",
                synced, skipped, failed, remaining);
        return summary;
    }

    private String resolveOrderIdForTransaction(Transaction tx) {
        try {
            if (tx.getPaymentGatewayResponse() != null && !tx.getPaymentGatewayResponse().isBlank()) {
                JsonNode node = objectMapper.readTree(tx.getPaymentGatewayResponse());
                if (node.has("id") && !node.get("id").asText("").isBlank()) {
                    return node.get("id").asText();
                }
                if (node.has("order") && node.get("order").has("id")
                        && !node.get("order").get("id").asText("").isBlank()) {
                    return node.get("order").get("id").asText();
                }
            }
        } catch (Exception ignored) {
            // Fall back to booking UUID below
        }
        return tx.getBooking() != null && tx.getBooking().getBookingId() != null
                ? tx.getBooking().getBookingId().toString()
                : null;
    }

    public static void applyCardMetadataToTransaction(Transaction transaction, MPGSPaymentResult result) {
        if (transaction == null || result == null) return;
        if (result.getCardType() != null && !result.getCardType().isBlank()) {
            transaction.setCardScheme(result.getCardType());
        }
        if (result.getCardBrand() != null && !result.getCardBrand().isBlank()) {
            transaction.setCardBrand(result.getCardBrand());
        }
        if (result.getCardFundingMethod() != null && !result.getCardFundingMethod().isBlank()) {
            transaction.setCardFundingMethod(result.getCardFundingMethod());
        }
        if (result.getCardIssuer() != null && !result.getCardIssuer().isBlank()) {
            transaction.setCardIssuer(result.getCardIssuer());
        }
        if (result.getCardMaskedNumber() != null && !result.getCardMaskedNumber().isBlank()) {
            transaction.setCardMaskedNumber(result.getCardMaskedNumber());
        }
        if (result.getCardLast4() != null && !result.getCardLast4().isBlank()) {
            transaction.setCardLast4(result.getCardLast4());
        }
        if (result.getCardExpiry() != null && !result.getCardExpiry().isBlank()) {
            transaction.setCardExpiry(result.getCardExpiry());
        }
        if (result.getCardholderName() != null && !result.getCardholderName().isBlank()) {
            transaction.setCardholderName(result.getCardholderName());
        }
    }
}
