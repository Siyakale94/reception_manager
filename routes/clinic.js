const express = require('express');
const router = express.Router();
const db = require('../database/db');
const notificationService = require('../services/notificationService');

// Get clinic settings
router.get('/settings', (req, res) => {
    try {
        const { clinicId = 1 } = req.query;
        const clinic = db.prepare('SELECT * FROM clinic WHERE id = ?').get(clinicId);

        if (!clinic) {
            return res.status(404).json({ error: 'Clinic not found' });
        }

        res.json(clinic);
    } catch (error) {
        console.error('Error getting clinic settings:', error);
        res.status(500).json({ error: 'Failed to get clinic settings' });
    }
});

// Update clinic settings
router.put('/settings', (req, res) => {
    try {
        const { clinicId = 1 } = req.query;
        const { name, doctorName, address, phone, slotDuration, startTime, endTime, breakStart, breakEnd } = req.body;

        const clinic = db.prepare('SELECT * FROM clinic WHERE id = ?').get(clinicId);
        if (!clinic) {
            return res.status(404).json({ error: 'Clinic not found' });
        }

        db.prepare(`
            UPDATE clinic SET
                name = COALESCE(?, name),
                doctor_name = COALESCE(?, doctor_name),
                address = COALESCE(?, address),
                phone = COALESCE(?, phone),
                slot_duration = COALESCE(?, slot_duration),
                start_time = COALESCE(?, start_time),
                end_time = COALESCE(?, end_time),
                break_start = COALESCE(?, break_start),
                break_end = COALESCE(?, break_end)
            WHERE id = ?
        `).run(name, doctorName, address, phone, slotDuration, startTime, endTime, breakStart, breakEnd, clinicId);

        const updated = db.prepare('SELECT * FROM clinic WHERE id = ?').get(clinicId);
        res.json(updated);
    } catch (error) {
        console.error('Error updating clinic settings:', error);
        res.status(500).json({ error: 'Failed to update clinic settings' });
    }
});

// Add delay buffer
router.post('/delay', (req, res) => {
    try {
        const { clinicId = 1, delayMinutes } = req.body;
        const today = new Date().toISOString().split('T')[0];

        if (!delayMinutes || delayMinutes < 0) {
            return res.status(400).json({ error: 'Valid delay minutes required' });
        }

        const result = db.prepare(`
            INSERT INTO delay (clinic_id, date, delay_minutes)
            VALUES (?, ?, ?)
        `).run(clinicId, today, delayMinutes);

        // Get total delay for today
        const totalDelay = db.prepare(`
            SELECT SUM(delay_minutes) as total FROM delay
            WHERE clinic_id = ? AND date = ?
        `).get(clinicId, today);

        // Broadcast queue update (wait times changed)
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, clinicId, today);

        res.json({
            id: result.lastInsertRowid,
            delayMinutes,
            totalDelayToday: totalDelay.total || 0
        });
    } catch (error) {
        console.error('Error adding delay:', error);
        res.status(500).json({ error: 'Failed to add delay' });
    }
});

// Get today's total delay
router.get('/delay', (req, res) => {
    try {
        const { clinicId = 1, date } = req.query;
        const targetDate = date || new Date().toISOString().split('T')[0];

        const totalDelay = db.prepare(`
            SELECT SUM(delay_minutes) as total FROM delay
            WHERE clinic_id = ? AND date = ?
        `).get(clinicId, targetDate);

        const delays = db.prepare(`
            SELECT * FROM delay
            WHERE clinic_id = ? AND date = ?
            ORDER BY added_at DESC
        `).all(clinicId, targetDate);

        res.json({
            totalDelayMinutes: totalDelay.total || 0,
            delays
        });
    } catch (error) {
        console.error('Error getting delay:', error);
        res.status(500).json({ error: 'Failed to get delay' });
    }
});

// Block time slots
router.post('/block', (req, res) => {
    try {
        const { clinicId = 1, date, startTime, endTime, reason } = req.body;

        if (!date || !startTime || !endTime) {
            return res.status(400).json({ error: 'Date, start time, and end time are required' });
        }

        const result = db.prepare(`
            INSERT INTO time_block (clinic_id, date, start_time, end_time, reason)
            VALUES (?, ?, ?, ?, ?)
        `).run(clinicId, date, startTime, endTime, reason || null);

        const block = db.prepare('SELECT * FROM time_block WHERE id = ?').get(result.lastInsertRowid);

        // Broadcast update
        const io = req.app.get('io');
        notificationService.broadcastQueueUpdate(io, clinicId, date);

        res.status(201).json(block);
    } catch (error) {
        console.error('Error blocking time:', error);
        res.status(500).json({ error: 'Failed to block time' });
    }
});

// Get blocked times
router.get('/blocks', (req, res) => {
    try {
        const { clinicId = 1, date } = req.query;

        let query = 'SELECT * FROM time_block WHERE clinic_id = ?';
        const params = [clinicId];

        if (date) {
            query += ' AND date = ?';
            params.push(date);
        }

        query += ' ORDER BY date, start_time';

        const blocks = db.prepare(query).all(...params);
        res.json(blocks);
    } catch (error) {
        console.error('Error getting blocks:', error);
        res.status(500).json({ error: 'Failed to get blocks' });
    }
});

// Delete block
router.delete('/block/:id', (req, res) => {
    try {
        const { id } = req.params;

        const block = db.prepare('SELECT * FROM time_block WHERE id = ?').get(id);
        if (!block) {
            return res.status(404).json({ error: 'Block not found' });
        }

        db.prepare('DELETE FROM time_block WHERE id = ?').run(id);

        res.json({ message: 'Block removed' });
    } catch (error) {
        console.error('Error removing block:', error);
        res.status(500).json({ error: 'Failed to remove block' });
    }
});

// Get doctor availability status
router.get('/doctor-status', (req, res) => {
    try {
        const { clinicId = 1 } = req.query;
        const clinic = db.prepare('SELECT doctor_status, doctor_name FROM clinic WHERE id = ?').get(clinicId);

        if (!clinic) {
            return res.status(404).json({ error: 'Clinic not found' });
        }

        res.json({
            status: clinic.doctor_status || 'available',
            doctorName: clinic.doctor_name
        });
    } catch (error) {
        console.error('Error getting doctor status:', error);
        res.status(500).json({ error: 'Failed to get doctor status' });
    }
});

// Toggle doctor availability status
router.put('/doctor-status', (req, res) => {
    try {
        const { clinicId = 1 } = req.query;
        const { status } = req.body;

        if (!status || !['available', 'busy'].includes(status)) {
            return res.status(400).json({ error: 'Status must be "available" or "busy"' });
        }

        db.prepare('UPDATE clinic SET doctor_status = ? WHERE id = ?').run(status, clinicId);

        const clinic = db.prepare('SELECT doctor_status, doctor_name FROM clinic WHERE id = ?').get(clinicId);

        // Broadcast status change to all connected clients
        const io = req.app.get('io');
        io.emit('doctor:status', {
            clinicId,
            status: clinic.doctor_status,
            doctorName: clinic.doctor_name
        });

        res.json({
            status: clinic.doctor_status,
            doctorName: clinic.doctor_name
        });
    } catch (error) {
        console.error('Error updating doctor status:', error);
        res.status(500).json({ error: 'Failed to update doctor status' });
    }
});

module.exports = router;

