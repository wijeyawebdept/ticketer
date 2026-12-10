package com.ticket.ticket_booking_system.config;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.ticket.ticket_booking_system.entity.Event;
import com.ticket.ticket_booking_system.repository.EventRepository;
import com.ticket.ticket_booking_system.service.AdminAuditService;

import lombok.RequiredArgsConstructor;

/**
 * Scheduler to automatically publish DRAFT events once their scheduled publish date and time is reached.
 */
@Component
@RequiredArgsConstructor
public class EventPublishScheduler {

    private static final Logger logger = LoggerFactory.getLogger(EventPublishScheduler.class);
    private static final ZoneId SRI_LANKA_ZONE = ZoneId.of("Asia/Colombo");

    private final EventRepository eventRepository;
    private final AdminAuditService auditService;

    /**
     * Check for events due for automatic publishing every minute (Sri Lanka Time / Asia/Colombo).
     * Cron expression: "0 * * * * *" runs at second 0 of every minute.
     */
    @Scheduled(cron = "0 * * * * *", zone = "Asia/Colombo")
    @Transactional
    public void publishScheduledEvents() {
        LocalDateTime now = LocalDateTime.now(SRI_LANKA_ZONE);

        logger.debug("Running scheduled check for events due to publish at {} (Asia/Colombo)", now);

        try {
            List<Event> eventsToPublish = eventRepository.findEventsDueForPublishing(now);

            if (eventsToPublish.isEmpty()) {
                return;
            }

            logger.info("Found {} scheduled event(s) to publish", eventsToPublish.size());

            for (Event event : eventsToPublish) {
                logger.info("Auto-publishing scheduled event: {} (ID: {}, scheduled for: {})",
                        event.getName(), event.getEventId(), event.getScheduledPublishTime());

                event.setStatus(Event.EventStatus.PUBLISHED);
                event.setActive(1);
                event.setScheduledPublishTime(null);
                eventRepository.save(event);

                try {
                    auditService.logAction(
                            event.getCreatedByUserId(),
                            "AUTO_PUBLISH_EVENT",
                            "EVENT",
                            event.getEventId(),
                            "Automatically published scheduled event: " + event.getName()
                    );
                } catch (Exception auditEx) {
                    logger.warn("Failed to log audit action for auto-published event {}: {}",
                            event.getEventId(), auditEx.getMessage());
                }

                logger.info("Successfully auto-published event: {} (ID: {})", event.getName(), event.getEventId());
            }
        } catch (Exception e) {
            logger.error("Error during scheduled event publish check: {}", e.getMessage(), e);
        }
    }
}
