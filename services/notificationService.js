const db = require('../database/db');

// Store for notification subscriptions (in-memory for prototype)
const subscriptions = new Map();

/**
 * Set notification preference for an appointment
 */
function setNotificationPreference(patientId, appointmentId, alertBeforeMinutes) {
    // Check if preference already exists
    const existing = db.prepare(`
        SELECT * FROM notification_pref 
        WHERE patient_id = ? AND appointment_id = ?
    `).get(patientId, appointmentId);

    if (existing) {
        db.prepare(`
            UPDATE notification_pref 
            SET alert_before_minutes = ?, sent = 0
            WHERE id = ?
        `).run(alertBeforeMinutes, existing.id);
        return existing.id;
    } else {
        const result = db.prepare(`
            INSERT INTO notification_pref (patient_id, appointment_id, alert_before_minutes)
            VALUES (?, ?, ?)
        `).run(patientId, appointmentId, alertBeforeMinutes);
        return result.lastInsertRowid;
    }
}

/**
 * Get notification preference for an appointment
 */
function getNotificationPreference(appointmentId) {
    return db.prepare(`
        SELECT * FROM notification_pref WHERE appointment_id = ?
    `).get(appointmentId);
}

/**
 * Check and trigger notifications for approaching appointments
 * This would be called periodically
 */
function checkAndTriggerNotifications(io, queueService) {
    const today = new Date().toISOString().split('T')[0];

    // Get all pending notifications
    const pendingNotifs = db.prepare(`
        SELECT np.*, a.clinic_id, a.status
        FROM notification_pref np
        JOIN appointment a ON np.appointment_id = a.id
        WHERE np.sent = 0 AND a.date = ? AND a.status IN ('scheduled', 'checked_in')
    `).all(today);

    for (const notif of pendingNotifs) {
        const waitTime = queueService.getEstimatedWaitTime(notif.appointment_id);

        // If wait time is less than or equal to alert threshold, send notification
        if (waitTime !== null && waitTime <= notif.alert_before_minutes) {
            // Mark as sent
            db.prepare('UPDATE notification_pref SET sent = 1 WHERE id = ?').run(notif.id);

            // Emit notification via Socket.IO
            io.to(`patient:${notif.patient_id}`).emit('notification', {
                type: 'approaching',
                appointmentId: notif.appointment_id,
                message: `Your turn is approaching! Estimated wait: ~${waitTime} minutes`,
                waitTime: waitTime
            });

            console.log(`Notification sent to patient ${notif.patient_id} for appointment ${notif.appointment_id}`);
        }
    }
}

/**
 * Send missed appointment notification
 */
function sendMissedNotification(io, patientId, appointmentId) {
    io.to(`patient:${patientId}`).emit('notification', {
        type: 'missed',
        appointmentId: appointmentId,
        message: 'You missed your appointment. Tap to rebook.'
    });
}

/**
 * Send queue update to all relevant parties
 */
function broadcastQueueUpdate(io, clinicId, date) {
    io.to(`queue:${clinicId}`).emit('queue:updated', { clinicId, date });
}

module.exports = {
    setNotificationPreference,
    getNotificationPreference,
    checkAndTriggerNotifications,
    sendMissedNotification,
    broadcastQueueUpdate
};
