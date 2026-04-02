const express = require('express');
const router = express.Router();
const db = require('../database/db');

// Register new patient or get existing
router.post('/', (req, res) => {
    try {
        const { name, phone, email } = req.body;

        if (!name || !phone) {
            return res.status(400).json({ error: 'Name and phone are required' });
        }

        // Check if patient exists
        let patient = db.prepare('SELECT * FROM patient WHERE phone = ?').get(phone);

        if (patient) {
            // Update name/email if changed
            db.prepare('UPDATE patient SET name = ?, email = ? WHERE id = ?')
                .run(name, email || null, patient.id);
            patient = db.prepare('SELECT * FROM patient WHERE id = ?').get(patient.id);
        } else {
            // Create new patient
            const result = db.prepare('INSERT INTO patient (name, phone, email) VALUES (?, ?, ?)')
                .run(name, phone, email || null);
            patient = db.prepare('SELECT * FROM patient WHERE id = ?').get(result.lastInsertRowid);
        }

        res.json(patient);
    } catch (error) {
        console.error('Error creating/updating patient:', error);
        res.status(500).json({ error: 'Failed to process patient' });
    }
});

// Find patient by phone
router.get('/phone/:phone', (req, res) => {
    try {
        const { phone } = req.params;
        const patient = db.prepare('SELECT * FROM patient WHERE phone = ?').get(phone);

        if (!patient) {
            return res.status(404).json({ error: 'Patient not found' });
        }

        res.json(patient);
    } catch (error) {
        console.error('Error finding patient:', error);
        res.status(500).json({ error: 'Failed to find patient' });
    }
});

// Get patient by ID
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const patient = db.prepare('SELECT * FROM patient WHERE id = ?').get(id);

        if (!patient) {
            return res.status(404).json({ error: 'Patient not found' });
        }

        res.json(patient);
    } catch (error) {
        console.error('Error getting patient:', error);
        res.status(500).json({ error: 'Failed to get patient' });
    }
});

// Get patient's appointment history
router.get('/:id/history', (req, res) => {
    try {
        const { id } = req.params;

        const appointments = db.prepare(`
            SELECT a.*, c.name as clinic_name, c.doctor_name
            FROM appointment a
            JOIN clinic c ON a.clinic_id = c.id
            WHERE a.patient_id = ?
            ORDER BY a.date DESC, a.time_slot DESC
            LIMIT 50
        `).all(id);

        res.json(appointments);
    } catch (error) {
        console.error('Error getting patient history:', error);
        res.status(500).json({ error: 'Failed to get patient history' });
    }
});

module.exports = router;
