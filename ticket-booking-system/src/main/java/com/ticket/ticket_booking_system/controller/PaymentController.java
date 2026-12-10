package com.ticket.ticket_booking_system.controller;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.ticket.ticket_booking_system.dto.request.InitiatePaymentRequest;
import com.ticket.ticket_booking_system.dto.response.MPGSPaymentResult;
import com.ticket.ticket_booking_system.dto.response.MPGSSessionResponse;
import com.ticket.ticket_booking_system.dto.response.PaymentVerificationResponse;
import com.ticket.ticket_booking_system.entity.Booking;
import com.ticket.ticket_booking_system.entity.Transaction;
import com.ticket.ticket_booking_system.entity.User;
import com.ticket.ticket_booking_system.repository.UserRepository;
import com.ticket.ticket_booking_system.service.BookingService;
import com.ticket.ticket_booking_system.service.EmailService;
import com.ticket.ticket_booking_system.service.MPGSPaymentService;
import com.ticket.ticket_booking_system.service.SeatService;
import com.ticket.ticket_booking_system.service.TransactionService;

import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@RestController
@RequestMapping("/api/payments")
@RequiredArgsConstructor
@Slf4j
public class PaymentController {

    private final MPGSPaymentService mpgsPaymentService;
    private final TransactionService transactionService;
    private final BookingService bookingService;
    private final EmailService emailService;
    private final SeatService seatService;
    private final UserRepository userRepository;

    @PostMapping("/initiate")
    @PreAuthorize("hasAnyRole('USER', 'ADMIN', 'SUPER_ADMIN')")
    public ResponseEntity<?> initiatePayment(
            @Valid @RequestBody InitiatePaymentRequest request,
            Authentication authentication) {

        log.info("Initiating payment for user: {}, amount: {}", authentication.getName(), request.getTotalAmount());

        Booking booking = null;
        try {
            UUID userId = extractUserIdFromAuth(authentication);

            // A new checkout supersedes any abandoned attempts for this event -
            // release their seats now instead of waiting for the stale-booking sweep.
            bookingService.cancelSupersededPendingBookings(userId, request.getEventId());

            booking = bookingService.createPendingBooking(userId, request);

            // Embed bookingId in returnUrl so MPGS sends it back in the redirect URL.
            // This avoids any localStorage/sessionStorage unreliability after external
            // redirects.
            String returnUrl = request.getReturnUrl()
                    + (request.getReturnUrl().contains("?") ? "&" : "?")
                    + "bookingId=" + booking.getBookingId().toString();

            String cancelUrl = request.getCancelUrl()
                    + (request.getCancelUrl().contains("?") ? "&" : "?")
                    + "bookingId=" + booking.getBookingId().toString();

            // SECURITY: charge the amount the server just calculated from DB ticket prices for
            // this booking — never the client-supplied totalAmount/amountInLkr from the request.
            BigDecimal gatewayAmount = booking.getTotalAmount();

            MPGSSessionResponse sessionResponse = mpgsPaymentService.createCheckoutSession(
                    booking.getBookingId(),
                    gatewayAmount,
                    "LKR",
                    returnUrl,
                    cancelUrl);

            transactionService.createPendingTransaction(
                    booking.getBookingId(),
                    gatewayAmount,
                    sessionResponse.getSessionId(),
                    sessionResponse.getSuccessIndicator());

            return ResponseEntity.ok(sessionResponse);

        } catch (org.springframework.web.client.RestClientResponseException e) {
            log.error("MPGS error: status={}, body={}", e.getStatusCode().value(), e.getResponseBodyAsString());

            // cleanup so you don't keep PENDING junk
            if (booking != null) {
                bookingService.cancelBookingAfterPaymentFailure(booking.getBookingId(), "MPGS rejected checkout session creation");
            }

            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).body(java.util.Map.of(
                    "message", "MPGS rejected the request",
                    "status", e.getStatusCode().value(),
                    "body", e.getResponseBodyAsString()));
        } catch (Exception e) {
            log.error("Payment initiation failed: {}", e.getMessage(), e);

            // cleanup so you don't keep PENDING junk
            if (booking != null) {
                bookingService.cancelBookingAfterPaymentFailure(booking.getBookingId(), "Payment initiation failed: " + e.getMessage());
            }

            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(java.util.Map.of(
                    "message", "Payment initiation failed. Please try again later."));
        }
    }

    @GetMapping("/verify")
    @PreAuthorize("hasAnyRole('USER', 'ADMIN', 'SUPER_ADMIN')")
    public ResponseEntity<PaymentVerificationResponse> verifyPayment(
            @RequestParam String sessionId,
            Authentication authentication) {

        log.info("Verifying payment for session: {}", sessionId);

        try {
            // Look up transaction first to get the MPGS orderId (= booking UUID)
            Transaction transaction = transactionService.getTransactionByReference(sessionId);
            if (transaction == null) {
                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("ERROR")
                        .message("Transaction not found. Please contact support.")
                        .build());
            }

            Booking booking = transaction.getBooking();
            if (booking != null) {
                try {
                    booking = bookingService.getBookingByIdWithDetails(booking.getBookingId());
                } catch (Exception ignored) {}
            }

            if (booking == null) {
                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("ERROR")
                        .message("Booking associated with transaction not found. Please contact support.")
                        .build());
            }

            UUID userId = extractUserIdFromAuth(authentication);
            UUID bookingUserId = (booking.getUser() != null) ? booking.getUser().getUserId() : null;
            if (bookingUserId != null && !bookingUserId.equals(userId) && !authentication.getAuthorities().stream()
                    .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN") || a.getAuthority().equals("ROLE_SUPER_ADMIN"))) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("FORBIDDEN")
                        .message("Not authorized to view this payment")
                        .build());
            }

            // Idempotency: if booking is already confirmed (e.g. page refresh), return
            // success immediately
            if (booking.getStatus() == Booking.BookingStatus.CONFIRMED) {
                log.info("Booking {} already confirmed, returning cached success", booking.getBookingId());
                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(true)
                        .status("SUCCESS")
                        .transactionId(transaction.getTransactionId().toString())
                        .bookingId(booking.getBookingId())
                        .bookingReference(booking.getBookingReference())
                        .amount(booking.getTotalAmount())
                        .message("Payment successful! Your booking is confirmed.")
                        .build());
            }

            // Verify against MPGS using the ORDER endpoint (orderId = bookingId = MPGS
            // order.id set during session creation)
            String orderId = booking.getBookingId().toString();
            MPGSPaymentResult result = mpgsPaymentService.verifyPaymentByOrder(orderId);

            Transaction.TransactionStatus newStatus = result.isSuccess()
                    ? Transaction.TransactionStatus.SUCCESS
                    : Transaction.TransactionStatus.FAILED;

            transactionService.updateTransactionStatus(sessionId, newStatus, result.getRawResponse());
            transactionService.updateTransactionCardDetails(sessionId, result);

            if (result.isSuccess()) {
                Booking confirmedBooking = bookingService.confirmBookingAfterPayment(booking.getBookingId());

                String customerEmail = confirmedBooking.getCustomerEmail() != null
                        ? confirmedBooking.getCustomerEmail()
                        : (confirmedBooking.getUser() != null ? confirmedBooking.getUser().getEmail() : null);

                try {
                    if (customerEmail != null) {
                        emailService.sendBookingConfirmationEmail(
                                confirmedBooking,
                                customerEmail,
                                transaction.getTransactionId().toString(),
                                result.getCardType());
                    }

                    if (confirmedBooking.getEvent() != null && confirmedBooking.getEvent().getOrganizer() != null) {
                        emailService.sendOrganizerTicketPurchaseEmail(confirmedBooking, confirmedBooking.getEvent().getOrganizer());
                    }
                } catch (Exception emailEx) {
                    log.warn("Non-fatal email notification error: {}", emailEx.getMessage());
                }

                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(true)
                        .status("SUCCESS")
                        .transactionId(transaction.getTransactionId().toString())
                        .bookingId(confirmedBooking.getBookingId())
                        .bookingReference(confirmedBooking.getBookingReference())
                        .amount(confirmedBooking.getTotalAmount())
                        .message("Payment successful! Your booking is confirmed.")
                        .paymentMethod(result.getCardType())
                        .build());
            } else {
                bookingService.cancelBookingAfterPaymentFailure(
                        booking.getBookingId(),
                        "Payment failed: " + (result.getErrorMessage() != null ? result.getErrorMessage() : "Unknown"));

                try {
                    seatService.releaseSeatHolds(booking.getUser().getUserId());
                } catch (Exception e) {
                    log.warn("Error releasing seat holds: {}", e.getMessage());
                }

                String customerEmail = booking.getUser().getEmail();
                emailService.sendPaymentFailureEmail(
                        customerEmail,
                        booking.getEvent().getName(),
                        booking.getTotalAmount(),
                        result.getErrorMessage());

                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("FAILED")
                        .message(result.getErrorMessage() != null
                                ? result.getErrorMessage()
                                : "Payment was declined. Please try again.")
                        .build());
            }

        } catch (Exception e) {
            log.error("Payment verification error", e);
            return ResponseEntity.ok(PaymentVerificationResponse.builder()
                    .success(false)
                    .status("ERROR")
                    .message("Failed to verify payment. Please contact support.")
                    .build());
        }
    }

    /**
     * Verify payment using the booking ID that MPGS echoes back in the returnUrl
     * redirect.
     * Uses the successIndicator/resultIndicator comparison — the official MPGS
     * Hosted Checkout verification approach, requires no additional MPGS API call.
     *
     * Mobile browsers (e.g. WhatsApp in-app browser -> Safari, or 3DS app-switch)
     * can lose localStorage JWT on redirect. When unauthenticated, access is still
     * allowed ONLY if the caller supplies the exact secret resultIndicator issued
     * by MPGS for this booking (verified in constant time against storedSuccessIndicator).
     */
    @GetMapping("/verify-by-booking")
    public ResponseEntity<PaymentVerificationResponse> verifyPaymentByBooking(
            @RequestParam UUID bookingId,
            @RequestParam(required = false) String resultIndicator,
            Authentication authentication) {

        log.info("Verifying payment by bookingId: {}, resultIndicator present: {}, authenticated: {}",
                bookingId, resultIndicator != null && !resultIndicator.isBlank(), isAuthenticatedUser(authentication));

        try {
            Booking booking;
            try {
                booking = bookingService.getBookingByIdWithDetails(bookingId);
            } catch (RuntimeException e) {
                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("ERROR")
                        .message("Booking not found. Please contact support.")
                        .build());
            }

            // Look up the PAYMENT transaction to retrieve stored successIndicator
            Transaction transaction = transactionService.getTransactionsByBookingId(bookingId)
                    .stream()
                    .filter(t -> t.getType() == Transaction.TransactionType.PAYMENT)
                    .findFirst()
                    .orElse(null);

            String storedSuccessIndicator = extractStoredSuccessIndicator(transaction);
            boolean indicatorMatches = isConstantTimeMatch(resultIndicator, storedSuccessIndicator);

            boolean authenticated = isAuthenticatedUser(authentication);
            if (authenticated) {
                UUID userId = extractUserIdFromAuth(authentication);
                UUID bookingUserId = (booking.getUser() != null) ? booking.getUser().getUserId() : null;
                boolean isAdmin = authentication.getAuthorities().stream()
                        .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN") || a.getAuthority().equals("ROLE_SUPER_ADMIN"));
                if (bookingUserId != null && !bookingUserId.equals(userId) && !isAdmin) {
                    return ResponseEntity.status(HttpStatus.FORBIDDEN).body(PaymentVerificationResponse.builder()
                            .success(false)
                            .status("FORBIDDEN")
                            .message("Not authorized to view this payment")
                            .build());
                }
            } else {
                // Unauthenticated mobile return: require exact cryptographic match with MPGS successIndicator.
                if (resultIndicator == null || resultIndicator.isBlank()) {
                    return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(PaymentVerificationResponse.builder()
                            .success(false)
                            .status("UNAUTHORIZED")
                            .message("Your session expired during payment. Please sign in to check your booking status.")
                            .build());
                }
                if (!indicatorMatches) {
                    return ResponseEntity.status(HttpStatus.FORBIDDEN).body(PaymentVerificationResponse.builder()
                            .success(false)
                            .status("FORBIDDEN")
                            .message("Could not authorize payment verification. Please sign in and check your bookings.")
                            .build());
                }
            }

            // Idempotency: already confirmed (e.g. page refresh or webhook confirmed first)
            if (booking.getStatus() == Booking.BookingStatus.CONFIRMED) {
                log.info("Booking {} already confirmed, returning cached success receipt", bookingId);
                return ResponseEntity.ok(buildSuccessReceiptResponse(booking, transaction));
            }

            if (transaction == null) {
                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("ERROR")
                        .message("Transaction not found. Please contact support.")
                        .build());
            }

            boolean isSuccess;
            MPGSPaymentResult orderDetailsResult = null;
            if (resultIndicator != null && storedSuccessIndicator != null) {
                // Official MPGS approach: compare resultIndicator from redirect URL vs stored successIndicator
                isSuccess = indicatorMatches;
                log.info("MPGS indicator comparison for booking {}: match={}", bookingId, isSuccess);
            } else {
                // Fallback (authenticated callers only): query the MPGS order API directly
                log.warn("Falling back to MPGS order API (resultIndicatorPresent={}, storedSuccessIndicatorPresent={})",
                        resultIndicator != null, storedSuccessIndicator != null);
                orderDetailsResult = mpgsPaymentService.verifyPaymentByOrder(bookingId.toString());
                isSuccess = orderDetailsResult.isSuccess();
                log.info("MPGS order API fallback result: success={}", isSuccess);
            }

            String rawResponse = "{\"resultIndicator\":\"" + resultIndicator + "\","
                    + "\"successIndicator\":\"" + storedSuccessIndicator + "\","
                    + "\"match\":" + isSuccess + "}";

            Transaction.TransactionStatus newStatus = isSuccess
                    ? Transaction.TransactionStatus.SUCCESS
                    : Transaction.TransactionStatus.FAILED;

            transactionService.updateTransactionStatus(
                    transaction.getTransactionReference(), newStatus, rawResponse);

            if (isSuccess) {
                // Fetch PCI-safe card metadata (scheme, funding method, issuing bank, masked number, expiry)
                // from MPGS Order API without ever blocking or failing confirmation if MPGS is temporarily slow.
                if (orderDetailsResult == null) {
                    try {
                        orderDetailsResult = mpgsPaymentService.verifyPaymentByOrder(bookingId.toString());
                    } catch (Exception cardEx) {
                        log.warn("Non-fatal MPGS card metadata lookup failed for booking {}: {}",
                                bookingId, cardEx.getMessage());
                    }
                }
                if (orderDetailsResult != null) {
                    try {
                        transactionService.updateTransactionCardDetails(
                                transaction.getTransactionReference(), orderDetailsResult);
                    } catch (Exception saveCardEx) {
                        log.warn("Non-fatal error saving card metadata for booking {}: {}",
                                bookingId, saveCardEx.getMessage());
                    }
                }
                // Mobile browsers can hit the return URL more than once, and the webhook
                // may confirm concurrently - treat an already-confirmed booking as success
                // instead of failing the whole verification.
                Booking confirmedBooking;
                try {
                    confirmedBooking = bookingService.confirmBookingAfterPayment(bookingId);
                } catch (RuntimeException confirmEx) {
                    Booking current = bookingService.getBookingByIdWithDetails(bookingId);
                    if (current.getStatus() == Booking.BookingStatus.CONFIRMED) {
                        confirmedBooking = current;
                    } else if (current.getStatus() == Booking.BookingStatus.CANCELLED) {
                        // The stale sweep released this booking just before the gateway
                        // captured the payment - revive and confirm rather than failing.
                        bookingService.reviveCancelledBookingForPayment(bookingId);
                        confirmedBooking = bookingService.confirmBookingAfterPayment(bookingId);
                    } else {
                        throw confirmEx;
                    }
                }

                String customerEmail = confirmedBooking.getCustomerEmail() != null
                        ? confirmedBooking.getCustomerEmail()
                        : (confirmedBooking.getUser() != null ? confirmedBooking.getUser().getEmail() : null);

                try {
                    if (customerEmail != null) {
                        emailService.sendBookingConfirmationEmail(
                                confirmedBooking,
                                customerEmail,
                                transaction.getTransactionId().toString(),
                                orderDetailsResult != null ? orderDetailsResult.getCardType() : null);
                    }

                    if (confirmedBooking.getEvent() != null && confirmedBooking.getEvent().getOrganizer() != null) {
                        emailService.sendOrganizerTicketPurchaseEmail(confirmedBooking, confirmedBooking.getEvent().getOrganizer());
                    }
                } catch (Exception emailEx) {
                    log.warn("Non-fatal email notification error in verify-by-booking: {}", emailEx.getMessage());
                }

                return ResponseEntity.ok(buildSuccessReceiptResponse(confirmedBooking, transaction));
            } else {
                bookingService.cancelBookingAfterPaymentFailure(
                        bookingId,
                        "Payment indicators did not match");

                try {
                    if (booking.getUser() != null) {
                        seatService.releaseSeatHolds(booking.getUser().getUserId());
                    }
                } catch (Exception e) {
                    log.warn("Error releasing seat holds: {}", e.getMessage());
                }

                String customerEmail = booking.getCustomerEmail() != null
                        ? booking.getCustomerEmail()
                        : (booking.getUser() != null ? booking.getUser().getEmail() : null);
                if (customerEmail != null && booking.getEvent() != null) {
                    emailService.sendPaymentFailureEmail(
                            customerEmail,
                            booking.getEvent().getName(),
                            booking.getTotalAmount(),
                            "Payment verification failed");
                }

                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("FAILED")
                        .message("Payment was declined. Please try again.")
                        .build());
            }

        } catch (Exception e) {
            log.error("Payment verification by booking error: {}", e.getMessage(), e);

            // The payment may actually have gone through (e.g. the browser hit the return
            // URL twice and a concurrent verification/webhook already confirmed the
            // booking). Report success instead of a false failure (only if authorized).
            try {
                Booking latest = bookingService.getBookingByIdWithDetails(bookingId);
                if (latest.getStatus() == Booking.BookingStatus.CONFIRMED) {
                    Transaction latestTx = transactionService.getTransactionsByBookingId(bookingId)
                            .stream()
                            .filter(t -> t.getType() == Transaction.TransactionType.PAYMENT)
                            .findFirst()
                            .orElse(null);
                    boolean authorizedFallback = isAuthenticatedUser(authentication)
                            || isConstantTimeMatch(resultIndicator, extractStoredSuccessIndicator(latestTx));
                    if (authorizedFallback) {
                        return ResponseEntity.ok(buildSuccessReceiptResponse(latest, latestTx));
                    }
                }
            } catch (Exception ignored) {
                // fall through to the generic response below
            }

            return ResponseEntity.ok(PaymentVerificationResponse.builder()
                    .success(false)
                    .status("ERROR")
                    .message("We could not confirm your payment yet. Please check your bookings or try again in a moment.")
                    .build());
        }
    }

    private boolean isAuthenticatedUser(Authentication authentication) {
        return authentication != null
                && authentication.isAuthenticated()
                && !(authentication instanceof AnonymousAuthenticationToken);
    }

    private String extractStoredSuccessIndicator(Transaction transaction) {
        if (transaction == null || transaction.getPaymentGatewayResponse() == null) {
            return null;
        }
        try {
            com.fasterxml.jackson.databind.JsonNode node = new com.fasterxml.jackson.databind.ObjectMapper()
                    .readTree(transaction.getPaymentGatewayResponse());
            if (node.has("successIndicator") && !node.get("successIndicator").isNull()) {
                return node.get("successIndicator").asText();
            }
        } catch (Exception parseEx) {
            log.warn("Could not parse stored gateway response: {}", parseEx.getMessage());
        }
        return null;
    }

    private boolean isConstantTimeMatch(String provided, String expected) {
        if (provided == null || expected == null || provided.isBlank() || expected.isBlank()) {
            return false;
        }
        return MessageDigest.isEqual(
                provided.getBytes(StandardCharsets.UTF_8),
                expected.getBytes(StandardCharsets.UTF_8));
    }

    private PaymentVerificationResponse buildSuccessReceiptResponse(Booking confirmedBooking, Transaction transaction) {
        String eventName = confirmedBooking.getEvent() != null ? confirmedBooking.getEvent().getName() : "N/A";
        String eventDate = "N/A";
        String eventTime = "N/A";
        if (confirmedBooking.getEventSchedule() != null) {
            if (confirmedBooking.getEventSchedule().getScheduleDate() != null)
                eventDate = confirmedBooking.getEventSchedule().getScheduleDate()
                        .format(java.time.format.DateTimeFormatter.ofPattern("dd MMMM yyyy"));
            if (confirmedBooking.getEventSchedule().getStartTime() != null)
                eventTime = confirmedBooking.getEventSchedule().getStartTime()
                        .format(java.time.format.DateTimeFormatter.ofPattern("hh:mm a"));
        }
        String venueName = "N/A";
        if (confirmedBooking.getEvent() != null) {
            venueName = confirmedBooking.getEvent().getVenueName() != null
                    ? confirmedBooking.getEvent().getVenueName()
                    : (confirmedBooking.getEvent().getVenue() != null
                            ? confirmedBooking.getEvent().getVenue().getName()
                            : "N/A");
        }
        String seatDetails = confirmedBooking.getBookingSeats() == null ? "" : confirmedBooking.getBookingSeats().stream()
                .sorted((a, b) -> {
                    if (Boolean.TRUE.equals(a.getIsSharedAreaTicket())
                            && !Boolean.TRUE.equals(b.getIsSharedAreaTicket()))
                        return 1;
                    if (!Boolean.TRUE.equals(a.getIsSharedAreaTicket())
                            && Boolean.TRUE.equals(b.getIsSharedAreaTicket()))
                        return -1;
                    return 0;
                })
                .map(bs -> {
                    if (Boolean.TRUE.equals(bs.getIsSharedAreaTicket()))
                        return "Shared Area #" + bs.getSharedAreaNumber() + " - " + bs.getTicketCode();
                    String seatLabel = bs.getVenueSeatId() != null ? bs.getVenueSeatId() : "Seat";
                    return seatLabel + " - " + bs.getTicketCode();
                })
                .collect(java.util.stream.Collectors.joining("\n"));
        String paymentDate = java.time.LocalDateTime.now()
                .format(java.time.format.DateTimeFormatter.ofPattern("dd MMMM yyyy, hh:mm a"));

        return PaymentVerificationResponse.builder()
                .success(true)
                .status("SUCCESS")
                .transactionId(transaction != null ? transaction.getTransactionId().toString() : null)
                .bookingId(confirmedBooking.getBookingId())
                .bookingReference(confirmedBooking.getBookingReference())
                .amount(confirmedBooking.getTotalAmount())
                .discountAmount(confirmedBooking.getDiscountAmount())
                .discountInfo(confirmedBooking.getDiscountInfo())
                .message("Payment successful! Your booking is confirmed.")
                .eventName(eventName)
                .eventDate(eventDate)
                .eventTime(eventTime)
                .venueName(venueName)
                .ticketCount(confirmedBooking.getBookingSeats() != null ? confirmedBooking.getBookingSeats().size() : 0)
                .seatDetails(seatDetails)
                .paymentDate(paymentDate)
                .build();
    }

    @PostMapping("/webhook")
    public ResponseEntity<Void> handleWebhook(
            @RequestBody String payload,
            @RequestHeader(value = "X-Gateway-Signature", required = false) String signature) {

        log.info("Received MPGS webhook");

        try {
            mpgsPaymentService.processWebhook(payload, signature);
            return ResponseEntity.ok().build();
        } catch (SecurityException e) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        } catch (Exception e) {
            log.error("Webhook processing failed", e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).build();
        }
    }

    @GetMapping("/status")
    @PreAuthorize("hasAnyRole('USER', 'ADMIN', 'SUPER_ADMIN')")
    public ResponseEntity<PaymentVerificationResponse> getPaymentStatus(
            @RequestParam String sessionId,
            Authentication authentication) {

        log.info("Getting payment status for session: {}", sessionId);

        try {
            Transaction transaction = transactionService.getTransactionByReference(sessionId);

            if (transaction == null) {
                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("NOT_FOUND")
                        .message("Payment not found")
                        .build());
            }

            Booking booking = transaction.getBooking();
            if (booking != null) {
                try {
                    booking = bookingService.getBookingByIdWithDetails(booking.getBookingId());
                } catch (Exception ignored) {}
            }

            if (booking == null) {
                return ResponseEntity.ok(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("NOT_FOUND")
                        .message("Booking not found")
                        .build());
            }

            UUID userId = extractUserIdFromAuth(authentication);
            UUID bookingUserId = (booking.getUser() != null) ? booking.getUser().getUserId() : null;
            if (bookingUserId != null && !bookingUserId.equals(userId) && !authentication.getAuthorities().stream()
                    .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN") || a.getAuthority().equals("ROLE_SUPER_ADMIN"))) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(PaymentVerificationResponse.builder()
                        .success(false)
                        .status("FORBIDDEN")
                        .message("Not authorized to view this payment")
                        .build());
            }

            boolean isSuccess = transaction.getStatus() == Transaction.TransactionStatus.SUCCESS;

            return ResponseEntity.ok(PaymentVerificationResponse.builder()
                    .success(isSuccess)
                    .status(transaction.getStatus().name())
                    .transactionId(transaction.getTransactionId().toString())
                    .bookingId(booking.getBookingId())
                    .bookingReference(booking.getBookingReference())
                    .amount(transaction.getAmount())
                    .build());

        } catch (Exception e) {
            log.error("Error getting payment status", e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(PaymentVerificationResponse.builder()
                            .success(false)
                            .status("ERROR")
                            .message("Error checking payment status")
                            .build());
        }
    }

    @PostMapping("/cancel")
    @PreAuthorize("hasAnyRole('USER', 'ADMIN', 'SUPER_ADMIN')")
    public ResponseEntity<java.util.Map<String, String>> cancelPayment(
            @RequestParam String bookingId,
            Authentication authentication) {

        log.info("Cancelling payment for booking: {}", bookingId);

        try {
            UUID bookingUuid = UUID.fromString(bookingId);
            Booking booking = bookingService.getBookingByIdWithDetails(bookingUuid);
            UUID userId = extractUserIdFromAuth(authentication);
            UUID bookingUserId = (booking.getUser() != null) ? booking.getUser().getUserId() : null;

            if (bookingUserId != null && !bookingUserId.equals(userId) && !authentication.getAuthorities().stream()
                    .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN") || a.getAuthority().equals("ROLE_SUPER_ADMIN"))) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(java.util.Map.of("message", "Not authorized to cancel this booking"));
            }

            if (booking.getStatus() == Booking.BookingStatus.PENDING
                    || booking.getStatus() == Booking.BookingStatus.CANCELLED) {
                bookingService.cancelBookingAfterPaymentFailure(bookingUuid, "Payment cancelled by customer");
                try {
                    seatService.releaseSeatHolds(userId);
                } catch (Exception holdEx) {
                    log.warn("Non-fatal legacy seat hold release error for user {}: {}", userId, holdEx.getMessage());
                }

                return ResponseEntity.ok(java.util.Map.of("message", "Booking cancelled, transaction abandoned, and seats released successfully"));
            } else {
                return ResponseEntity.badRequest().body(java.util.Map.of("message", "Only pending bookings can be cancelled"));
            }

        } catch (Exception e) {
            log.error("Error cancelling payment", e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(java.util.Map.of("message", "Error cancelling booking"));
        }
    }

    private UUID extractUserIdFromAuth(Authentication authentication) {
        String email = authentication.getName();
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new RuntimeException("User not found: " + email));
        return user.getUserId();
    }
}
