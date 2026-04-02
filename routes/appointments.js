const express = require('express');
const router = express.Router();
const db = require('../database/db');
const slotService = require('../services/slotService');
const notificationService = require('../services/notificationService');

// Book a new appointment
router.post('/', (req, res) => {
    try {
        const { patientId, clinicId = 1, date, timeSlot, alertBeforeMinutes } = req.body;

        if (!patientId || !date || !timeSlot) {
            return res.status(400).json({ error: 'Patient ID, date, and time slot are required' });
        }

        // Validate date (only today or tomorrow)
        const today = new Date().toISOString().split('T')[0];
        const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

        if (date !== today && date !== tomorrow) {
            return res.status(400).json({ error: 'Can only book for today or tomorrow' });
        }


        // Check slot availability
        if (!slotService.isSlotAvailable(clinicId, date, timeSlot)) {
            return res.status(400).json({ error: 'This time slot is not available' });
        }

        // Validate patient exists
        const patientExists = db.prepare('SELECT 1 FROM patient WHERE id = ?').get(patientId);
        if (!patientExists) {
            return res.status(400).json({ error: 'Invalid patient ID. Please log in again.' });
        }


        // Create appointment
        const result = db.prepare(`
            INSERT INTO appointment (clinic_id, patient_id, date, time_slot, status, type)
            VALUES (?, ?, ?, ?, 'scheduled', 'scheduled')
        `).run(clinicId, patientId, date, timeSlot);

        const appointmentId = result.lastInsertRowid;

        // Set notification preference if provided
        if (alertBeforeMinutes) {
            notificationService.setNotificationPreference(patientId, appointmentId, alertBeforeMinutes);
        }

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);

        // Broadcast queue update
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, clinicId, date);

        res.status(201).json(appointment);
    } catch (error) {
        console.error('Error booking appointment:', error);
        res.status(500).json({ error: 'Failed to book appointment' });
    }
});

// Get appointment details
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;

        const appointment = db.prepare(`
            SELECT a.*, p.name as patient_name, p.phone as patient_phone,
                   c.name as clinic_name, c.doctor_name
            FROM appointment a
            JOIN patient p ON a.patient_id = p.id
            JOIN clinic c ON a.clinic_id = c.id
            WHERE a.id = ?
        `).get(id);

        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        // Get notification preference
        const notifPref = notificationService.getNotificationPreference(id);
        appointment.alertBeforeMinutes = notifPref ? notifPref.alert_before_minutes : null;

        res.json(appointment);
    } catch (error) {
        console.error('Error getting appointment:', error);
        res.status(500).json({ error: 'Failed to get appointment' });
    }
});

// Reschedule appointment (only to later slot same day)
router.put('/:id/reschedule', (req, res) => {
    try {
        const { id } = req.params;
        const { newTimeSlot } = req.body;

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(id);

        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        if (appointment.status !== 'scheduled') {
            return res.status(400).json({ error: 'Can only reschedule scheduled appointments' });
        }

        // Check if new slot is later than current
        if (newTimeSlot <= appointment.time_slot) {
            return res.status(400).json({ error: 'Can only reschedule to a later time slot' });
        }

        // Check slot availability
        if (!slotService.isSlotAvailable(appointment.clinic_id, appointment.date, newTimeSlot)) {
            return res.status(400).json({ error: 'This time slot is not available' });
        }

        // Update appointment
        db.prepare('UPDATE appointment SET time_slot = ? WHERE id = ?').run(newTimeSlot, id);

        const updated = db.prepare('SELECT * FROM appointment WHERE id = ?').get(id);

        // Broadcast queue update
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, appointment.clinic_id, appointment.date);

        res.json(updated);
    } catch (error) {
        console.error('Error rescheduling appointment:', error);
        res.status(500).json({ error: 'Failed to reschedule appointment' });
    }
});

// Cancel appointment
router.delete('/:id', (req, res) => {
    try {
        const { id } = req.params;

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(id);

        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        db.prepare('UPDATE appointment SET status = ? WHERE id = ?').run('cancelled', id);

        // Broadcast queue update
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, appointment.clinic_id, appointment.date);

        res.json({ message: 'Appointment cancelled' });
    } catch (error) {
        console.error('Error cancelling appointment:', error);
        res.status(500).json({ error: 'Failed to cancel appointment' });
    }
});

// Update notification preference
router.put('/:id/notification', (req, res) => {
    try {
        const { id } = req.params;
        const { alertBeforeMinutes } = req.body;

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(id);

        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        notificationService.setNotificationPreference(appointment.patient_id, id, alertBeforeMinutes);

        res.json({ message: 'Notification preference updated' });
    } catch (error) {
        console.error('Error updating notification:', error);
        res.status(500).json({ error: 'Failed to update notification' });
    }
});

// Get appointments for a patient
router.get('/patient/:patientId', (req, res) => {
    try {
        const { patientId } = req.params;
        const { date } = req.query;

        let query = `
            SELECT a.*, c.name as clinic_name, c.doctor_name
            FROM appointment a
            JOIN clinic c ON a.clinic_id = c.id
            WHERE a.patient_id = ?
        `;
        const params = [patientId];

        if (date) {
            query += ' AND a.date = ?';
            params.push(date);
        }

        query += ' ORDER BY a.date DESC, a.time_slot ASC';

        const appointments = db.prepare(query).all(...params);
        res.json(appointments);
    } catch (error) {
        console.error('Error getting patient appointments:', error);
        res.status(500).json({ error: 'Failed to get appointments' });
    }
});

module.exports = router;
