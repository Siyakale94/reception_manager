const express = require('express');
const router = express.Router();
const slotService = require('../services/slotService');

// Get available slots for a date
router.get('/', (req, res) => {
    try {
        const { clinicId = 1, date } = req.query;

        if (!date) {
            return res.status(400).json({ error: 'Date is required' });
        }

        // Validate date (only today or tomorrow)
        const today = new Date().toISOString().split('T')[0];
        const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

        if (date !== today && date !== tomorrow) {
            return res.status(400).json({ error: 'Can only view slots for today or tomorrow' });
        }

        const availableSlots = slotService.getAvailableSlots(clinicId, date);
        const allSlots = slotService.generateSlots(clinicId, date);

        // Return both all slots and available slots for UI display
        const slotsWithStatus = allSlots.map(slot => ({
            time: slot,
            available: availableSlots.includes(slot)
        }));

        res.json({
            date,
            slots: slotsWithStatus,
            availableCount: availableSlots.length,
            totalCount: allSlots.length
        });
    } catch (error) {
        console.error('Error getting slots:', error);
        res.status(500).json({ error: 'Failed to get slots' });
    }
});

module.exports = router;
