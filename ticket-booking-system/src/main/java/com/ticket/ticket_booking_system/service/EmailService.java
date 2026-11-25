package com.ticket.ticket_booking_system.service;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.stream.Collectors;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.scheduling.annotation.Async;
import org.thymeleaf.TemplateEngine;
import org.thymeleaf.context.Context;

import jakarta.annotation.PostConstruct;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import lombok.extern.slf4j.Slf4j;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.MultiFormatWriter;
import com.google.zxing.client.j2se.MatrixToImageWriter;
import com.google.zxing.common.BitMatrix;
import com.ticket.ticket_booking_system.entity.Booking;
import com.ticket.ticket_booking_system.entity.BookingSeat;
import com.ticket.ticket_booking_system.entity.Event;
import com.ticket.ticket_booking_system.entity.Organizer;
import com.ticket.ticket_booking_system.entity.OrganizerEmployee;
import com.ticket.ticket_booking_system.entity.TicketCategory;

@Service
@Slf4j
public class EmailService {

    private final JavaMailSender mailSender;
    private final TemplateEngine templateEngine;

    @Value("${app.mail.fromEmail:noreply@ticketer.lk}")
    private String fromEmail;

    @Value("${app.mail.fromName:Ticketer.lk}")
    private String fromName;

    @Value("${app.mail.toEmail:ishanf@wijeya.lk}")
    private String contactRecipient;

    @Value("${app.frontend.base-url:http://localhost:3000}")
    private String frontendBaseUrl;

    @Value("${app.backend.base-url:http://localhost:8081}")
    private String backendBaseUrl;

    @Value("${app.mail.fallback.enabled:true}")
    private boolean fallbackEnabled;

    @Value("${app.mail.fallback.host:smtp.gmail.com}")
    private String fallbackHost;

    @Value("${app.mail.fallback.port:587}")
    private int fallbackPort;

    @Value("${app.mail.fallback.username:}")
    private String fallbackUsername;

    @Value("${app.mail.fallback.password:}")
    private String fallbackPassword;

    @Value("${app.mail.fallback.fromEmail:}")
    private String fallbackFromEmail;

    private JavaMailSender fallbackMailSender;

    public EmailService(JavaMailSender mailSender, TemplateEngine templateEngine) {
        this.mailSender = mailSender;
        this.templateEngine = templateEngine;
    }

    @PostConstruct
    public void initFallbackMailSender() {
        if (fallbackEnabled && fallbackHost != null && !fallbackHost.isBlank() && fallbackUsername != null && !fallbackUsername.isBlank()) {
            JavaMailSenderImpl sender = new JavaMailSenderImpl();
            sender.setHost(fallbackHost);
            sender.setPort(fallbackPort);
            sender.setUsername(fallbackUsername);
            String cleanPassword = (fallbackPassword != null) ? fallbackPassword.replace(" ", "") : "";
            sender.setPassword(cleanPassword);

            Properties props = sender.getJavaMailProperties();
            props.put("mail.transport.protocol", "smtp");
            props.put("mail.smtp.auth", "true");
            props.put("mail.smtp.starttls.enable", "true");
            props.put("mail.smtp.starttls.required", "true");
            props.put("mail.smtp.connectiontimeout", "5000");
            props.put("mail.smtp.timeout", "5000");
            props.put("mail.smtp.writetimeout", "5000");

            this.fallbackMailSender = sender;
            log.info("EmailService: Fallback Gmail SMTP sender initialized successfully for {}", fallbackUsername);
        }
    }

    public void sendHtml(String toEmail, String subject, String htmlBody) throws MessagingException {
        sendHtml(toEmail, subject, htmlBody, Collections.emptyMap());
    }

    public void sendHtml(String toEmail, String subject, String htmlBody, Map<String, byte[]> inlineImages) throws MessagingException {
        try {
            log.info("Attempting to send email to: {} via primary SMTP...", toEmail);
            sendViaSender(this.mailSender, this.fromEmail, this.fromName, toEmail, subject, htmlBody, inlineImages);
            log.info("Email sent successfully via primary SMTP to: {}", toEmail);
        } catch (Exception primaryEx) {
            log.warn("Primary SMTP failed to send email to {}: {}. Checking fallback...", toEmail, primaryEx.getMessage());
            if (this.fallbackMailSender != null) {
                try {
                    log.info("Attempting fallback email sending to: {} via Gmail SMTP...", toEmail);
                    String senderEmail = (this.fallbackFromEmail != null && !this.fallbackFromEmail.isBlank())
                            ? this.fallbackFromEmail
                            : this.fallbackUsername;
                    sendViaSender(this.fallbackMailSender, senderEmail, this.fromName, toEmail, subject, htmlBody, inlineImages);
                    log.info("Email sent successfully via fallback Gmail SMTP to: {}", toEmail);
                    return;
                } catch (Exception fallbackEx) {
                    log.error("Both primary and fallback SMTP failed for recipient {}. Primary error: {}, Fallback error: {}",
                            toEmail, primaryEx.getMessage(), fallbackEx.getMessage(), fallbackEx);
                    if (fallbackEx instanceof MessagingException) {
                        throw (MessagingException) fallbackEx;
                    }
                    throw new MessagingException("Primary and fallback SMTP both failed: " + fallbackEx.getMessage(), fallbackEx);
                }
            }
            if (primaryEx instanceof MessagingException) {
                throw (MessagingException) primaryEx;
            }
            throw new MessagingException("Primary SMTP failed: " + primaryEx.getMessage(), primaryEx);
        }
    }

    private void sendViaSender(JavaMailSender sender, String from, String name, String toEmail, String subject, String htmlBody, Map<String, byte[]> inlineImages) throws MessagingException {
        MimeMessage message = sender.createMimeMessage();
        MimeMessageHelper helper =
                new MimeMessageHelper(message, MimeMessageHelper.MULTIPART_MODE_MIXED_RELATED, "UTF-8");

        try {
            helper.setFrom(from, name);
        } catch (java.io.UnsupportedEncodingException e) {
            throw new MessagingException("Invalid From name encoding", e);
        }

        if (toEmail.contains(",")) {
            helper.setTo(toEmail.split("\\s*,\\s*"));
        } else {
            helper.setTo(toEmail);
        }
        helper.setSubject(subject);
        helper.setText(htmlBody, true);

        if (inlineImages != null) {
            for (Map.Entry<String, byte[]> entry : inlineImages.entrySet()) {
                if (entry.getValue() != null && entry.getKey() != null) {
                    helper.addInline(entry.getKey(), new ByteArrayResource(entry.getValue()), "image/png");
                }
            }
        }

        sender.send(message);
    }

    public void sendBookingConfirmationEmail(Booking booking, String customerEmail) {
        try {
            // Build seat details string
            String seatDetails = booking.getBookingSeats().stream()
                    .sorted((a, b) -> {
                        // Sort shared-area tickets last, regular seats first
                        if (Boolean.TRUE.equals(a.getIsSharedAreaTicket()) && !Boolean.TRUE.equals(b.getIsSharedAreaTicket())) return 1;
                        if (!Boolean.TRUE.equals(a.getIsSharedAreaTicket()) && Boolean.TRUE.equals(b.getIsSharedAreaTicket())) return -1;
                        return 0;
                    })
                    .map(bs -> {
                        if (Boolean.TRUE.equals(bs.getIsSharedAreaTicket())) {
                            return "Shared Area #" + bs.getSharedAreaNumber()
                                    + " - Ticket: " + bs.getTicketCode();
                        }
                        String seatLabel = bs.getVenueSeatId() != null ? bs.getVenueSeatId() : "Seat";
                        return seatLabel + " - Ticket: " + bs.getTicketCode();
                    })
                    .collect(Collectors.joining("\n"));

            // Resolve event date & time from schedule, fall back gracefully
            String eventDate = "N/A";
            String eventTime = "N/A";
            if (booking.getEventSchedule() != null) {
                if (booking.getEventSchedule().getScheduleDate() != null) {
                    eventDate = booking.getEventSchedule().getScheduleDate()
                            .format(DateTimeFormatter.ofPattern("dd MMMM yyyy"));
                }
                if (booking.getEventSchedule().getStartTime() != null) {
                    eventTime = booking.getEventSchedule().getStartTime()
                            .format(DateTimeFormatter.ofPattern("hh:mm a"));
                }
            }

            // Resolve venue name
            String venueName = "N/A";
            if (booking.getEvent() != null) {
                venueName = booking.getEvent().getVenueName() != null
                        ? booking.getEvent().getVenueName()
                        : (booking.getEvent().getVenue() != null ? booking.getEvent().getVenue().getName() : "N/A");
            }

            // Build Thymeleaf context
            Context ctx = new Context();
            ctx.setVariable("bookingReference", booking.getBookingReference());
            ctx.setVariable("eventName", booking.getEvent() != null ? booking.getEvent().getName() : "N/A");
            ctx.setVariable("eventDate", eventDate);
            ctx.setVariable("eventTime", eventTime);
            ctx.setVariable("venueName", venueName);
            ctx.setVariable("ticketCount", booking.getBookingSeats().size());
            ctx.setVariable("seatDetails", seatDetails);
            ctx.setVariable("currency", booking.getCurrency() != null ? booking.getCurrency() : "LKR");
            ctx.setVariable("totalAmount", booking.getTotalAmount());
            ctx.setVariable("discountAmount", booking.getDiscountAmount());
            ctx.setVariable("discountInfo", booking.getDiscountInfo());
            // Payment receipt fields — null here so the receipt section is hidden
            ctx.setVariable("transactionId", null);
            ctx.setVariable("paymentMethod", null);
            ctx.setVariable("paymentDate", null);
            ctx.setVariable("qrCodeBase64", null);
            ctx.setVariable("individualTicket", false);
            ctx.setVariable("emailTickets", Collections.emptyList());

            String htmlBody = templateEngine.process("emails/booking-confirmation", ctx);
            String subject = "Booking Confirmed - " + booking.getBookingReference();

            sendHtml(customerEmail, subject, htmlBody);
            log.info("Booking confirmation email sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send booking confirmation email to {}: {}", customerEmail, e.getMessage());
        }
    }

    /**
     * Send booking confirmation email WITH payment receipt details.
     * Called immediately after a successful payment gateway response.
     */
    public void sendBookingConfirmationEmail(Booking booking, String customerEmail,
            String transactionId, String paymentMethod) {
        try {
            List<BookingSeat> bookingSeats = booking.getBookingSeats().stream()
                    .sorted(Comparator.comparing((BookingSeat seat) -> Boolean.TRUE.equals(seat.getIsSharedAreaTicket()))
                            .thenComparing(EmailService::getSeatLabel)
                            .thenComparing(BookingSeat::getTicketCode))
                    .toList();
            String seatDetails = bookingSeats.stream()
                    .map(seat -> getSeatLabel(seat) + " - Ticket: " + seat.getTicketCode())
                    .collect(Collectors.joining("\n"));

            String eventDate = "N/A";
            String eventTime = "N/A";
            if (booking.getEventSchedule() != null) {
                if (booking.getEventSchedule().getScheduleDate() != null) {
                    eventDate = booking.getEventSchedule().getScheduleDate()
                            .format(DateTimeFormatter.ofPattern("dd MMMM yyyy"));
                }
                if (booking.getEventSchedule().getStartTime() != null) {
                    eventTime = booking.getEventSchedule().getStartTime()
                            .format(DateTimeFormatter.ofPattern("hh:mm a"));
                }
            }

            String venueName = "N/A";
            if (booking.getEvent() != null) {
                venueName = booking.getEvent().getVenueName() != null
                        ? booking.getEvent().getVenueName()
                        : (booking.getEvent().getVenue() != null ? booking.getEvent().getVenue().getName() : "N/A");
            }

            String paymentDate = LocalDateTime.now().format(DateTimeFormatter.ofPattern("dd MMMM yyyy, hh:mm a"));
            List<EmailTicketItem> emailTickets = new ArrayList<>();
            Map<String, byte[]> inlineImages = new HashMap<>();

            for (int i = 0; i < bookingSeats.size(); i++) {
                BookingSeat seat = bookingSeats.get(i);
                String seatLabel = getSeatLabel(seat);
                String signature = CheckInService.computeHmacSignature(
                        seat.getTicketCode(), booking.getBookingReference(), null);
                String qrContent = "{\"app\":\"TICKETER\",\"type\":\"TICKET\",\"ref\":\""
                        + booking.getBookingReference() + "\",\"ticket\":\"" + seat.getTicketCode()
                        + "\",\"seat\":\"" + seatLabel + "\",\"sig\":\"" + signature + "\"}";
                byte[] qrBytes = generateQrCodeBytes(qrContent);
                String cid = "ticketqr" + (i + 1);
                if (qrBytes != null) {
                    inlineImages.put(cid, qrBytes);
                }

                emailTickets.add(new EmailTicketItem(
                        seat.getTicketCode(),
                        seatLabel,
                        Boolean.TRUE.equals(seat.getIsSharedAreaTicket()),
                        seat.getSharedAreaNumber(),
                        qrBytes != null ? Base64.getEncoder().encodeToString(qrBytes) : null,
                        cid
                ));
            }

            Context summaryContext = new Context();
            summaryContext.setVariable("bookingReference", booking.getBookingReference());
            summaryContext.setVariable("eventName", booking.getEvent() != null ? booking.getEvent().getName() : "N/A");
            summaryContext.setVariable("eventDate", eventDate);
            summaryContext.setVariable("eventTime", eventTime);
            summaryContext.setVariable("venueName", venueName);
            summaryContext.setVariable("ticketCount", bookingSeats.size());
            summaryContext.setVariable("seatDetails", seatDetails);
            summaryContext.setVariable("currency", booking.getCurrency() != null ? booking.getCurrency() : "LKR");
            summaryContext.setVariable("totalAmount", booking.getTotalAmount());
            summaryContext.setVariable("discountAmount", booking.getDiscountAmount());
            summaryContext.setVariable("discountInfo", booking.getDiscountInfo());
            summaryContext.setVariable("transactionId", transactionId);
            summaryContext.setVariable("paymentMethod", paymentMethod);
            summaryContext.setVariable("paymentDate", paymentDate);
            summaryContext.setVariable("individualTicket", false);
            summaryContext.setVariable("emailTickets", emailTickets);

            for (int i = 0; i < emailTickets.size(); i++) {
                EmailTicketItem ticket = emailTickets.get(i);
                try {
                    Context ticketContext = new Context(summaryContext.getLocale());
                    for (String variableName : summaryContext.getVariableNames()) {
                        ticketContext.setVariable(variableName, summaryContext.getVariable(variableName));
                    }
                    ticketContext.setVariable("individualTicket", true);
                    ticketContext.setVariable("ticketCount", 1);
                    ticketContext.setVariable("ticketPosition", i + 1);
                    ticketContext.setVariable("totalTicketCount", emailTickets.size());
                    ticketContext.setVariable("seatDetails", ticket.getSeatLabel() + " - Ticket: " + ticket.getTicketCode());
                    ticketContext.setVariable("emailTickets", List.of(ticket));

                    Map<String, byte[]> ticketImages = new HashMap<>();
                    byte[] qrBytes = inlineImages.get(ticket.getCid());
                    if (qrBytes != null) {
                        ticketImages.put(ticket.getCid(), qrBytes);
                    }

                    String htmlBody = templateEngine.process("emails/booking-confirmation", ticketContext);
                    String subject = "Ticket " + (i + 1) + " of " + emailTickets.size()
                            + " - " + booking.getBookingReference();
                    sendHtml(customerEmail, subject, htmlBody, ticketImages);
                    log.info("Individual ticket email {}/{} sent to {} for ticket {}",
                            i + 1, emailTickets.size(), customerEmail, ticket.getTicketCode());
                } catch (Exception e) {
                    log.error("Failed to send individual ticket email for {} to {}: {}",
                            ticket.getTicketCode(), customerEmail, e.getMessage());
                }
            }

            try {
                String htmlBody = templateEngine.process("emails/booking-confirmation", summaryContext);
                String subject = "Payment Confirmed - " + booking.getBookingReference();
                sendHtml(customerEmail, subject, htmlBody, inlineImages);
                log.info("Payment confirmation summary email with {} ticket QR codes sent to {}",
                        bookingSeats.size(), customerEmail);
            } catch (Exception e) {
                log.error("Failed to send payment confirmation summary email to {}: {}",
                        customerEmail, e.getMessage());
            }
        } catch (Exception e) {
            log.error("Failed to prepare ticket emails to {}: {}", customerEmail, e.getMessage());
        }
    }

    private static String getSeatLabel(BookingSeat seat) {
        if (Boolean.TRUE.equals(seat.getIsSharedAreaTicket())) {
            return "Shared Area #" + seat.getSharedAreaNumber();
        }
        return seat.getVenueSeatId() != null ? seat.getVenueSeatId() : "Seat";
    }

    // ── Email Ticket Item Data Class ──────────────────────────────────────────

    public static class EmailTicketItem {
        private String ticketCode;
        private String seatLabel;
        private boolean isSharedArea;
        private Integer sharedAreaNumber;
        private String qrCodeBase64;
        private String cid;

        public EmailTicketItem(String ticketCode, String seatLabel, boolean isSharedArea, Integer sharedAreaNumber, String qrCodeBase64, String cid) {
            this.ticketCode = ticketCode;
            this.seatLabel = seatLabel;
            this.isSharedArea = isSharedArea;
            this.sharedAreaNumber = sharedAreaNumber;
            this.qrCodeBase64 = qrCodeBase64;
            this.cid = cid;
        }

        public EmailTicketItem(String ticketCode, String seatLabel, boolean isSharedArea, Integer sharedAreaNumber, String qrCodeBase64) {
            this(ticketCode, seatLabel, isSharedArea, sharedAreaNumber, qrCodeBase64, null);
        }

        public String getTicketCode() { return ticketCode; }
        public String getSeatLabel() { return seatLabel; }
        public boolean isSharedArea() { return isSharedArea; }
        public Integer getSharedAreaNumber() { return sharedAreaNumber; }
        public String getQrCodeBase64() { return qrCodeBase64; }
        public String getCid() { return cid; }
    }

    // ── Event Notifications ───────────────────────────────────────────────────

    public void sendEventRequestAdminNotificationEmail(String adminEmail, String organizerName, String eventName) {
        try {
            Context ctx = new Context();
            ctx.setVariable("title", "New Event Request");
            ctx.setVariable("recipientName", "Admin");
            ctx.setVariable("message", organizerName + " has submitted a new event request and it is awaiting your approval.");
            ctx.setVariable("eventName", eventName);
            ctx.setVariable("feedback", null);

            String htmlBody = templateEngine.process("emails/event-notification", ctx);
            String subject = "New Event Request - " + eventName;

            sendHtml(adminEmail, subject, htmlBody);
            log.info("Event request admin notification sent to: {}", adminEmail);
        } catch (Exception e) {
            log.error("Failed to send event request admin notification to {}: {}", adminEmail, e.getMessage());
        }
    }

    public void sendEventApprovedEmail(String organizerEmail, String organizerName, String eventName) {
        try {
            Context ctx = new Context();
            ctx.setVariable("title", "Event Request Approved");
            ctx.setVariable("recipientName", organizerName);
            ctx.setVariable("message", "Great news! Your event request has been approved by the admin. It is now in DRAFT status and ready to be published when you are ready.");
            ctx.setVariable("eventName", eventName);
            ctx.setVariable("feedback", null);

            String htmlBody = templateEngine.process("emails/event-notification", ctx);
            String subject = "Event Request Approved - " + eventName;

            sendHtml(organizerEmail, subject, htmlBody);
            log.info("Event approved notification sent to: {}", organizerEmail);
        } catch (Exception e) {
            log.error("Failed to send event approved notification to {}: {}", organizerEmail, e.getMessage());
        }
    }

    public void sendEventRejectedEmail(String organizerEmail, String organizerName, String eventName, String feedback) {
        try {
            Context ctx = new Context();
            ctx.setVariable("title", "Event Request Rejected");
            ctx.setVariable("recipientName", organizerName);
            ctx.setVariable("message", "Unfortunately, your event request has been rejected by the admin. Please review the feedback below.");
            ctx.setVariable("eventName", eventName);
            ctx.setVariable("feedback", feedback);

            String htmlBody = templateEngine.process("emails/event-notification", ctx);
            String subject = "Event Request Rejected - " + eventName;

            sendHtml(organizerEmail, subject, htmlBody);
            log.info("Event rejected notification sent to: {}", organizerEmail);
        } catch (Exception e) {
            log.error("Failed to send event rejected notification to {}: {}", organizerEmail, e.getMessage());
        }
    }

    // ── QR Code helper ────────────────────────────────────────────────────────

    public byte[] generateQrCodeBytes(String content) {
        try {
            BitMatrix matrix = new MultiFormatWriter().encode(content, BarcodeFormat.QR_CODE, 280, 280);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            MatrixToImageWriter.writeToStream(matrix, "PNG", out);
            return out.toByteArray();
        } catch (Exception e) {
            log.warn("QR code generation failed: {}", e.getMessage());
            return null;
        }
    }

    public String generateQrCodeBase64(String content) {
        byte[] bytes = generateQrCodeBytes(content);
        return bytes != null ? Base64.getEncoder().encodeToString(bytes) : null;
    }

    public void sendPasswordResetEmail(String customerEmail, String firstName, String resetLink) {
        try {
            System.out.println("EmailService: sendPasswordResetEmail called for " + customerEmail);
            Context ctx = new Context();
            ctx.setVariable("firstName", firstName);
            ctx.setVariable("resetLink", resetLink);
            ctx.setVariable("expiryHours", 24);

            String htmlBody = templateEngine.process("emails/forgot-password", ctx);
            String subject = "Reset Your Ticketer Password";

            sendHtml(customerEmail, subject, htmlBody);
            System.out.println("EmailService: Password reset email sent successfully to " + customerEmail);
            log.info("Password reset email sent to: {}", customerEmail);
        } catch (Exception e) {
            System.err.println("EmailService ERROR: Failed to send password reset email to " + customerEmail + ": " + e.getMessage());
            e.printStackTrace();
            log.error("Failed to send password reset email to {}: {}", customerEmail, e.getMessage());
        }
    }

    public void sendPaymentFailureEmail(String customerEmail, String eventName, BigDecimal amount, String errorMessage) {
        try {
            Context ctx = new Context();
            ctx.setVariable("eventName", eventName);
            ctx.setVariable("currency", "LKR");
            ctx.setVariable("amount", amount);
            ctx.setVariable("errorMessage", errorMessage != null ? errorMessage : "Unknown error. Please try again.");

            String htmlBody = templateEngine.process("emails/payment-failure", ctx);
            String subject = "Payment Failed - " + eventName;

            sendHtml(customerEmail, subject, htmlBody);
            log.info("Payment failure email sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send payment failure email to {}: {}", customerEmail, e.getMessage());
        }
    }

    @Async
    public void sendRefundConfirmationEmail(Booking booking, String customerEmail, BigDecimal refundAmount, String reason) {
        try {
            String eventName = booking.getEvent() != null ? booking.getEvent().getName() : "N/A";

            Context ctx = new Context();
            ctx.setVariable("bookingReference", booking.getBookingReference());
            ctx.setVariable("eventName", eventName);
            ctx.setVariable("currency", "LKR");
            ctx.setVariable("refundAmount", refundAmount);
            ctx.setVariable("originalAmount", booking.getTotalAmount());
            ctx.setVariable("reason", reason != null ? reason : "N/A");

            String htmlBody = templateEngine.process("emails/refund-confirmation", ctx);
            String subject = "Refund Processed - " + booking.getBookingReference();

            sendHtml(customerEmail, subject, htmlBody);
            log.info("Refund confirmation email sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send refund confirmation email to {}: {}", customerEmail, e.getMessage());
        }
    }

    // ── Step 4: Welcome email ──────────────────────────────────────────────────

    public void sendWelcomeEmail(String customerEmail, String firstName) {
        try {
            Context ctx = new Context();
            ctx.setVariable("firstName", firstName);
            ctx.setVariable("browseUrl", frontendBaseUrl + "/events");

            String htmlBody = templateEngine.process("emails/welcome", ctx);
            String subject = "Welcome to Ticketer!";

            sendHtml(customerEmail, subject, htmlBody);
            log.info("Welcome email sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send welcome email to {}: {}", customerEmail, e.getMessage());
        }
    }

    // ── Step 5: Booking cancellation email ────────────────────────────────────

    public void sendBookingCancellationEmail(Booking booking, String customerEmail) {
        try {
            String firstName = (booking.getUser() != null) ? booking.getUser().getFirstName() : "Customer";
            String eventName = (booking.getEvent() != null) ? booking.getEvent().getName() : "N/A";

            Context ctx = new Context();
            ctx.setVariable("firstName", firstName);
            ctx.setVariable("bookingReference", booking.getBookingReference());
            ctx.setVariable("eventName", eventName);
            ctx.setVariable("cancellationReason", booking.getCancellationReason());

            String htmlBody = templateEngine.process("emails/booking-cancellation", ctx);
            String subject = "Your Booking Has Been Cancelled - " + booking.getBookingReference();

            sendHtml(customerEmail, subject, htmlBody);
            log.info("Booking cancellation email sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send booking cancellation email to {}: {}", customerEmail, e.getMessage());
        }
    }
    // ── Email verification code ───────────────────────────────────────────────

    public void sendEmailVerificationCode(String customerEmail, String firstName, String code) {
        try {
            Context ctx = new Context();
            ctx.setVariable("firstName", firstName);
            ctx.setVariable("code", code);

            String htmlBody = templateEngine.process("emails/email-verification", ctx);
            String subject = "Your Ticketer Verification Code: " + code;

            sendHtml(customerEmail, subject, htmlBody);
            log.info("Email verification code sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send email verification code to {}: {}", customerEmail, e.getMessage());
        }
    }
    // ── Login notification email ─────────────────────────────────────────────

    public void sendLoginNotificationEmail(String customerEmail, String firstName) {
        try {
            String loginTime = LocalDateTime.now()
                    .format(DateTimeFormatter.ofPattern("dd MMMM yyyy, hh:mm a"));

            Context ctx = new Context();
            ctx.setVariable("firstName", firstName);
            ctx.setVariable("email", customerEmail);
            ctx.setVariable("loginTime", loginTime);
            ctx.setVariable("changePasswordUrl", frontendBaseUrl + "/change-password");

            String htmlBody = templateEngine.process("emails/login-notification", ctx);
            String subject = "New Login to Your Ticketer Account";

            sendHtml(customerEmail, subject, htmlBody);
            log.info("Login notification email sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send login notification email to {}: {}", customerEmail, e.getMessage());
        }
    }

    // ── Step 6: Contact form email (migrated from MailService) ────────────────

    public void sendContactEmail(String senderName, String senderEmail, String message) {
        try {
            String subject = "New contact message from " + senderName;
            String htmlBody = "<h3>New message</h3>"
                    + "<p><b>Name:</b> " + escapeHtml(senderName) + "</p>"
                    + "<p><b>Email:</b> " + escapeHtml(senderEmail) + "</p>"
                    + "<p><b>Message:</b><br/>" + escapeHtml(message).replace("\n", "<br/>") + "</p>";

            sendHtml(contactRecipient, subject, htmlBody);
            log.info("Contact email forwarded from: {}", senderEmail);
        } catch (Exception e) {
            log.error("Failed to forward contact email from {}: {}", senderEmail, e.getMessage());
        }
    }

    // ── Event assignment email (organizer/admin assigns employee to event) ──────

    public void sendEventAssignmentEmail(OrganizerEmployee employee, Event event,
                                         Organizer assignedBy,
                                         String roleDescription, String notes) {
        try {
            Context ctx = new Context();
            ctx.setVariable("employeeFirstName", employee.getFirstName());
            ctx.setVariable("employeeEmail",     employee.getEmail());
            ctx.setVariable("eventName",         event.getName());
            ctx.setVariable("assignedByName",    assignedBy.getFirstName() + " " + assignedBy.getLastName());
            ctx.setVariable("roleDescription",   roleDescription);
            ctx.setVariable("notes",             notes);
            ctx.setVariable("loginUrl",          frontendBaseUrl + "/login/tkemp");

            String html    = templateEngine.process("emails/event-assignment", ctx);
            String subject = "Event Assignment: " + event.getName();
            sendHtml(employee.getEmail(), subject, html);
            log.info("Event assignment email sent to: {}", employee.getEmail());
        } catch (Exception e) {
            log.error("Failed to send event assignment email to {}: {}", employee.getEmail(), e.getMessage());
        }
    }

    // ── Organizer event assignment email (admin assigns an event to an organizer) ──

    @Async
    public void sendOrganizerEventAssignmentEmail(Organizer organizer, Event event) {
        try {
            Context ctx = new Context();
            ctx.setVariable("organizerFirstName", organizer.getFirstName());
            ctx.setVariable("organizerEmail",     organizer.getEmail());
            ctx.setVariable("eventName",          event.getName());
            ctx.setVariable("eventId",            event.getEventId());
            ctx.setVariable("loginUrl",           frontendBaseUrl + "/login/tkorg");

            String html    = templateEngine.process("emails/organizer-event-assignment", ctx);
            String subject = "New Event Assigned to You: " + event.getName();
            sendHtml(organizer.getEmail(), subject, html);
            log.info("Organizer event assignment email sent to: {}", organizer.getEmail());
        } catch (Exception e) {
            log.error("Failed to send organizer event assignment email to {}: {}", organizer.getEmail(), e.getMessage());
        }
    }

    // ── Organizer ticket purchase email (notifies organizer when a customer buys a ticket) ──

    @Async
    public void sendOrganizerTicketPurchaseEmail(Booking booking, Organizer organizer) {
        try {
            Context ctx = new Context();
            ctx.setVariable("organizerFirstName", organizer.getFirstName());
            ctx.setVariable("eventName", booking.getEvent().getName());
            
            String shortBookingId = booking.getBookingId() != null ? 
                booking.getBookingId().toString().substring(0, 8).toUpperCase() : "UNKNOWN";
            ctx.setVariable("bookingId", shortBookingId);
            
            String customerName = booking.getUser() != null ? 
                booking.getUser().getFirstName() + " " + booking.getUser().getLastName() : "Guest User";
            ctx.setVariable("customerName", customerName);
            
            String customerEmail = booking.getUser() != null ? booking.getUser().getEmail() : "Not provided";
            ctx.setVariable("customerEmail", customerEmail);
            
            ctx.setVariable("ticketCount", booking.getBookingSeats() != null ? booking.getBookingSeats().size() : 0);
            
            String formattedAmount = "LKR " + (booking.getTotalAmount() != null ? String.format("%.2f", booking.getTotalAmount()) : "0.00");
            ctx.setVariable("totalAmount", formattedAmount);
            
            ctx.setVariable("loginUrl", frontendBaseUrl + "/login/tkorg");

            String html = templateEngine.process("emails/organizer-ticket-purchase", ctx);
            String subject = "New Ticket Purchase: " + booking.getEvent().getName();
            sendHtml(organizer.getEmail(), subject, html);
            log.info("Organizer ticket purchase email sent to: {}", organizer.getEmail());
        } catch (Exception e) {
            log.error("Failed to send organizer ticket purchase email to {}: {}", organizer.getEmail(), e.getMessage());
        }
    }

    @Async
    public void sendDealNotificationEmail(String customerEmail, String firstName, String eventName, TicketCategory tc) {
        try {
            Context ctx = new Context();
            ctx.setVariable("firstName", firstName);
            ctx.setVariable("eventName", eventName);
            ctx.setVariable("categoryName", tc.getCategoryName());
            ctx.setVariable("dealLabel", tc.getDealLabel());
            
            String dealDetails;
            if ("BUY_X_GET_Y_FREE".equals(tc.getDealType())) {
                dealDetails = "Buy " + tc.getDealBuyQuantity() + " Get " + tc.getDealFreeQuantity() + " FREE!";
            } else {
                dealDetails = tc.getDealDiscountPercentage() + "% DISCOUNT!";
            }
            ctx.setVariable("dealDetails", dealDetails);
            ctx.setVariable("price", tc.getPrice());
            ctx.setVariable("browseUrl", frontendBaseUrl + "/events/" + tc.getEvent().getEventId());

            String htmlBody = templateEngine.process("emails/deal-notification", ctx);
            String subject = "Exclusive Deal: " + tc.getDealLabel() + " for " + eventName;

            sendHtml(customerEmail, subject, htmlBody);
            log.info("Deal notification email sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send deal notification email to {}: {}", customerEmail, e.getMessage());
        }
    }

    @Async
    public void sendNewEventsSummaryEmail(String customerEmail, String firstName, java.util.List<Event> newEvents) {
        try {
            Context ctx = new Context();
            ctx.setVariable("firstName", firstName);
            ctx.setVariable("events", newEvents);
            ctx.setVariable("browseUrl", frontendBaseUrl + "/events");
            ctx.setVariable("backendBaseUrl", backendBaseUrl);

            String htmlBody = templateEngine.process("emails/new-events-summary", ctx);
            String subject = "New Events on Ticketer - Don't Miss Out!";

            sendHtml(customerEmail, subject, htmlBody);
            log.info("New events summary email sent to: {}", customerEmail);
        } catch (Exception e) {
            log.error("Failed to send new events summary email to {}: {}", customerEmail, e.getMessage());
        }
    }

    private static String escapeHtml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&#x27;");
    }
}