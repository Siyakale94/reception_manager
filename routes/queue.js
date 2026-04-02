const express = require('express');
const router = express.Router();
const db = require('../database/db');
const queueService = require('../services/queueService');
const notificationService = require('../services/notificationService');

// Get today's queue
router.get('/', (req, res) => {
    try {
        const { clinicId = 1, date } = req.query;
        const targetDate = date || new Date().toISOString().split('T')[0];

        const queue = queueService.getQueue(clinicId, targetDate);

        // Add position and wait time to each appointment
        const enrichedQueue = queue.map((appt, index) => {
            const position = queueService.getQueuePosition(appt.id);
            const waitTime = queueService.getEstimatedWaitTime(appt.id);

            return {
                ...appt,
                queuePosition: position ? position.position : null,
                estimatedWaitMinutes: waitTime,
                isCurrentPatient: position ? position.isCurrentPatient : false
            };
        });

        res.json(enrichedQueue);
    } catch (error) {
        console.error('Error getting queue:', error);
        res.status(500).json({ error: 'Failed to get queue' });
    }
});

// Get queue status for a specific appointment
router.get('/:appointmentId/status', (req, res) => {
    try {
        const { appointmentId } = req.params;

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);
        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        const position = queueService.getQueuePosition(appointmentId);
        const waitTime = queueService.getEstimatedWaitTime(appointmentId);

        // Get current patient info
        const currentPatient = db.prepare(`
            SELECT a.id, p.name as patient_name
            FROM appointment a
            JOIN patient p ON a.patient_id = p.id
            WHERE a.clinic_id = ? AND a.date = ? AND a.status = 'in_progress'
            LIMIT 1
        `).get(appointment.clinic_id, appointment.date);

        res.json({
            appointmentId: parseInt(appointmentId),
            status: appointment.status,
            queuePosition: position ? position.position : null,
            estimatedWaitMinutes: waitTime,
            isCurrentPatient: position ? position.isCurrentPatient : false,
            currentPatient: currentPatient || null
        });
    } catch (error) {
        console.error('Error getting queue status:', error);
        res.status(500).json({ error: 'Failed to get queue status' });
    }
});

// Check in patient
router.put('/:appointmentId/checkin', (req, res) => {
    try {
        const { appointmentId } = req.params;

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);
        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        if (appointment.status !== 'scheduled') {
            return res.status(400).json({ error: 'Can only check in scheduled appointments' });
        }

        db.prepare(`
            UPDATE appointment 
            SET status = 'checked_in', check_in_time = datetime('now') 
            WHERE id = ?
        `).run(appointmentId);

        const updated = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);

        // Broadcast queue update
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, appointment.clinic_id, appointment.date);

        res.json(updated);
    } catch (error) {
        console.error('Error checking in:', error);
        res.status(500).json({ error: 'Failed to check in' });
    }
});

// Start treatment (currently being treated)
router.put('/:appointmentId/start', (req, res) => {
    try {
        const { appointmentId } = req.params;

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);
        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        // Complete any currently in_progress appointment first
        db.prepare(`
            UPDATE appointment 
            SET status = 'completed', end_time = datetime('now')
            WHERE clinic_id = ? AND date = ? AND status = 'in_progress'
        `).run(appointment.clinic_id, appointment.date);

        // Start this appointment
        db.prepare(`
            UPDATE appointment 
            SET status = 'in_progress', start_time = datetime('now') 
            WHERE id = ?
        `).run(appointmentId);

        const updated = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);

        // Broadcast queue update
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, appointment.clinic_id, appointment.date);

        res.json(updated);
    } catch (error) {
        console.error('Error starting treatment:', error);
        res.status(500).json({ error: 'Failed to start treatment' });
    }
});

// Complete appointment
router.put('/:appointmentId/complete', (req, res) => {
    try {
        const { appointmentId } = req.params;

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);
        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        db.prepare(`
            UPDATE appointment 
            SET status = 'completed', end_time = datetime('now') 
            WHERE id = ?
        `).run(appointmentId);

        const updated = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);

        // Broadcast queue update
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, appointment.clinic_id, appointment.date);

        res.json(updated);
    } catch (error) {
        console.error('Error completing appointment:', error);
        res.status(500).json({ error: 'Failed to complete appointment' });
    }
});

// Mark as missed
router.put('/:appointmentId/missed', (req, res) => {
    try {
        const { appointmentId } = req.params;

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);
        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        db.prepare('UPDATE appointment SET status = ? WHERE id = ?').run('missed', appointmentId);

        const updated = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);

        // Send missed notification
        const io = req.app.get('io');
        notificationService.sendMissedNotification(io, appointment.patient_id, appointmentId);
        notificationService.broadcastQueueUpdate(io, appointment.clinic_id, appointment.date);

        res.json(updated);
    } catch (error) {
        console.error('Error marking as missed:', error);
        res.status(500).json({ error: 'Failed to mark as missed' });
    }
});

// Add walk-in patient
router.post('/walkin', (req, res) => {
    try {
        const { patientId, clinicId = 1 } = req.body;
        const today = new Date().toISOString().split('T')[0];

        if (!patientId) {
            return res.status(400).json({ error: 'Patient ID is required' });
        }

        // Check if walk-in can be added
        const canAdd = queueService.canAddWalkIn(clinicId);

        // For prototype, we'll allow walk-ins with a warning
        // In production, might want to enforce the rule strictly

        // Get current time as slot
        const now = new Date();
        const hours = now.getHours().toString().padStart(2, '0');
        const mins = Math.floor(now.getMinutes() / 15) * 15; // Round to nearest 15
        const timeSlot = `${hours}:${mins.toString().padStart(2, '0')}`;

        // Create walk-in appointment
        const result = db.prepare(`
            INSERT INTO appointment (clinic_id, patient_id, date, time_slot, status, type, check_in_time)
            VALUES (?, ?, ?, ?, 'checked_in', 'walkin', datetime('now'))
        `).run(clinicId, patientId, today, timeSlot);

        const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(result.lastInsertRowid);

        // Broadcast queue update
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, clinicId, today);

        res.status(201).json({
            ...appointment,
            walkInWarning: !canAdd.canAdd ? canAdd.reason : null
        });
    } catch (error) {
        console.error('Error adding walk-in:', error);
        res.status(500).json({ error: 'Failed to add walk-in' });
    }
});

module.exports = router;
