package com.ticket.ticket_booking_system.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Properties;
import java.util.Set;
import java.util.stream.Collectors;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.util.ReflectionTestUtils;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templatemode.TemplateMode;
import org.thymeleaf.templateresolver.ClassLoaderTemplateResolver;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.client.j2se.BufferedImageLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import com.ticket.ticket_booking_system.entity.Booking;
import com.ticket.ticket_booking_system.entity.BookingSeat;
import com.ticket.ticket_booking_system.entity.Event;
import com.ticket.ticket_booking_system.entity.EventSchedule;

import javax.imageio.ImageIO;

import jakarta.mail.Multipart;
import jakarta.mail.Part;
import jakarta.mail.Session;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;

@ExtendWith(MockitoExtension.class)
class EmailServiceTest {

    private static final String CUSTOMER_EMAIL = "customer@example.com";
    private static final String BOOKING_REFERENCE = "BK-EMAIL-TEST";
    private static final String TRANSACTION_ID = "TXN-EMAIL-TEST";

    @Mock
    private JavaMailSender mailSender;

    private EmailService emailService;

    @BeforeEach
    void setUp() throws Exception {
        ClassLoaderTemplateResolver templateResolver = new ClassLoaderTemplateResolver();
        templateResolver.setPrefix("templates/");
        templateResolver.setSuffix(".html");
        templateResolver.setTemplateMode(TemplateMode.HTML);
        templateResolver.setCharacterEncoding("UTF-8");

        SpringTemplateEngine templateEngine = new SpringTemplateEngine();
        templateEngine.setTemplateResolver(templateResolver);
        emailService = new EmailService(mailSender, templateEngine);
        ReflectionTestUtils.setField(emailService, "fromEmail", "noreply@ticketer.test");
        ReflectionTestUtils.setField(emailService, "fromName", "Ticketer");

        when(mailSender.createMimeMessage()).thenAnswer(invocation ->
                new MimeMessage(Session.getInstance(new Properties())));
    }

    @ParameterizedTest
    @CsvSource({"1, 2", "5, 6", "10, 11"})
    @DisplayName("Sends one email per seat plus one summary containing every QR")
    void sendsIndividualTicketEmailsAndSummary(int ticketCount, int expectedEmailCount) throws Exception {
        Booking booking = createBooking(ticketCount);
        Set<String> expectedTicketCodes = booking.getBookingSeats().stream()
                .map(BookingSeat::getTicketCode)
                .collect(Collectors.toSet());

        emailService.sendBookingConfirmationEmail(
                booking, CUSTOMER_EMAIL, TRANSACTION_ID, "Visa");

        ArgumentCaptor<MimeMessage> messageCaptor = ArgumentCaptor.forClass(MimeMessage.class);
        verify(mailSender, times(expectedEmailCount)).send(messageCaptor.capture());
        List<MimeMessage> messages = messageCaptor.getAllValues();

        Set<String> individuallyEmailedTickets = new HashSet<>();
        Set<Integer> ticketPositions = new HashSet<>();
        Set<String> summaryQrTickets = new HashSet<>();
        boolean summaryFound = false;

        for (MimeMessage message : messages) {
            assertEquals(CUSTOMER_EMAIL,
                    ((InternetAddress) message.getAllRecipients()[0]).getAddress());
            MessageContent content = extractContent(message);
            String subject = message.getSubject();

            if (subject.startsWith("Ticket ")) {
                assertTrue(subject.matches("Ticket \\d+ of " + ticketCount + " - " + BOOKING_REFERENCE));
                assertFalse(content.html().contains("Payment Receipt"));
                assertFalse(content.html().contains("Total Amount Paid"));
                assertEquals(1, content.images().size());

                JsonNode qrPayload = decodeQr(content.images().get(0));
                String ticketCode = qrPayload.get("ticket").asText();
                assertTrue(expectedTicketCodes.contains(ticketCode));
                assertTrue(individuallyEmailedTickets.add(ticketCode));
                assertEquals("TICKETER", qrPayload.get("app").asText());
                assertEquals("TICKET", qrPayload.get("type").asText());
                assertEquals(BOOKING_REFERENCE, qrPayload.get("ref").asText());
                assertEquals(CheckInService.computeHmacSignature(ticketCode, BOOKING_REFERENCE, null),
                        qrPayload.get("sig").asText());

                Set<String> displayedTicketCodes = expectedTicketCodes.stream()
                        .filter(code -> content.html().contains(code))
                        .collect(Collectors.toSet());
                assertEquals(Set.of(ticketCode), displayedTicketCodes);

                int position = Integer.parseInt(subject.substring(
                        "Ticket ".length(), subject.indexOf(" of ")));
                ticketPositions.add(position);
            } else {
                assertEquals("Payment Confirmed - " + BOOKING_REFERENCE, subject);
                assertTrue(content.html().contains("Payment Receipt"));
                assertEquals(ticketCount, content.images().size());
                for (String ticketCode : expectedTicketCodes) {
                    assertTrue(content.html().contains("Ticket Code: " + ticketCode));
                }
                for (byte[] image : content.images()) {
                    JsonNode qrPayload = decodeQr(image);
                    assertEquals("TICKET", qrPayload.get("type").asText());
                    summaryQrTickets.add(qrPayload.get("ticket").asText());
                }
                summaryFound = true;
            }
        }

        assertTrue(summaryFound);
        assertEquals(expectedTicketCodes, individuallyEmailedTickets);
        assertEquals(expectedTicketCodes, summaryQrTickets);
        assertEquals(ticketCount, ticketPositions.size());
        assertEquals("Payment Confirmed - " + BOOKING_REFERENCE,
                messages.get(messages.size() - 1).getSubject());
    }

    @Test
    @DisplayName("Includes shared-area tickets in individual and summary emails")
    void includesSharedAreaTickets() throws Exception {
        Booking booking = createBooking(1);
        booking.addSeat(BookingSeat.builder()
                .ticketCode("TK-SHARED-001")
                .isSharedAreaTicket(true)
                .sharedAreaNumber(3)
                .priceAtBooking(new BigDecimal("1000.00"))
                .build());

        emailService.sendBookingConfirmationEmail(
                booking, CUSTOMER_EMAIL, TRANSACTION_ID, "Visa");

        ArgumentCaptor<MimeMessage> messageCaptor = ArgumentCaptor.forClass(MimeMessage.class);
        verify(mailSender, times(3)).send(messageCaptor.capture());
        List<MimeMessage> messages = messageCaptor.getAllValues();

        for (MimeMessage message : messages) {
            MessageContent content = extractContent(message);
            if (message.getSubject().startsWith("Ticket ")) {
                if (content.html().contains("TK-SHARED-001")) {
                    assertTrue(content.html().contains("Shared Area #3"));
                    assertEquals(1, content.images().size());
                }
            } else {
                assertTrue(content.html().contains("Shared Area #3"));
                assertTrue(content.html().contains("TK-SHARED-001"));
                assertEquals(2, content.images().size());
            }
        }
    }

    private Booking createBooking(int ticketCount) {
        Event event = Event.builder()
                .name("Test Event")
                .venueName("Test Venue")
                .build();
        EventSchedule schedule = EventSchedule.builder()
                .scheduleDate(LocalDate.of(2026, 12, 31))
                .startTime(LocalTime.of(18, 0))
                .build();
        Booking booking = Booking.builder()
                .bookingReference(BOOKING_REFERENCE)
                .event(event)
                .eventSchedule(schedule)
                .currency("LKR")
                .totalAmount(new BigDecimal(ticketCount).multiply(new BigDecimal("1000.00")))
                .requestSeparateTickets(false)
                .build();

        for (int i = 1; i <= ticketCount; i++) {
            boolean sharedArea = ticketCount > 1 && i == ticketCount;
            booking.addSeat(BookingSeat.builder()
                    .ticketCode(String.format("TK-TEST-%03d", i))
                    .venueSeatId(sharedArea ? null : String.format("A-%02d", i))
                    .isSharedAreaTicket(sharedArea)
                    .sharedAreaNumber(sharedArea ? 3 : null)
                    .priceAtBooking(new BigDecimal("1000.00"))
                    .build());
        }

        return booking;
    }

    private MessageContent extractContent(MimeMessage message) throws Exception {
        message.saveChanges();
        StringBuilder html = new StringBuilder();
        List<byte[]> images = new ArrayList<>();
        collectContent(message, html, images);
        return new MessageContent(html.toString(), images);
    }

    private void collectContent(Part part, StringBuilder html, List<byte[]> images) throws Exception {
        if (part.isMimeType("multipart/*")) {
            Multipart multipart = (Multipart) part.getContent();
            for (int i = 0; i < multipart.getCount(); i++) {
                collectContent(multipart.getBodyPart(i), html, images);
            }
        } else if (part.isMimeType("text/html")) {
            html.append((String) part.getContent());
        } else if (part.isMimeType("image/png")) {
            try (InputStream input = part.getInputStream()) {
                images.add(input.readAllBytes());
            }
        }
    }

    private JsonNode decodeQr(byte[] imageBytes) throws Exception {
        BufferedImage image = ImageIO.read(new ByteArrayInputStream(imageBytes));
        assertNotNull(image);
        BinaryBitmap bitmap = new BinaryBitmap(
                new HybridBinarizer(new BufferedImageLuminanceSource(image)));
        String payload = new QRCodeReader().decode(bitmap).getText();
        return new ObjectMapper().readTree(payload);
    }

    private record MessageContent(String html, List<byte[]> images) {
    }
}
