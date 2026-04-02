const db = require('../database/db');

/**
 * Generate time slots for a given date based on clinic settings
 */
function generateSlots(clinicId, date) {
    const clinic = db.prepare('SELECT * FROM clinic WHERE id = ?').get(clinicId);
    if (!clinic) return [];

    const slots = [];
    const [startHour, startMin] = clinic.start_time.split(':').map(Number);
    const [endHour, endMin] = clinic.end_time.split(':').map(Number);
    const [breakStartHour, breakStartMin] = (clinic.break_start || '13:00').split(':').map(Number);
    const [breakEndHour, breakEndMin] = (clinic.break_end || '14:00').split(':').map(Number);

    const slotDuration = clinic.slot_duration || 15;

    let currentTime = startHour * 60 + startMin; // Convert to minutes
    const endTime = endHour * 60 + endMin;
    const breakStart = breakStartHour * 60 + breakStartMin;
    const breakEnd = breakEndHour * 60 + breakEndMin;

    while (currentTime < endTime) {
        // Skip break time
        if (currentTime >= breakStart && currentTime < breakEnd) {
            currentTime = breakEnd;
            continue;
        }

        const hours = Math.floor(currentTime / 60);
        const mins = currentTime % 60;
        const timeSlot = `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;

        slots.push(timeSlot);
        currentTime += slotDuration;
    }

    return slots;
}

/**
 * Get available slots for a date (excluding booked and blocked)
 */
function getAvailableSlots(clinicId, date) {
    const allSlots = generateSlots(clinicId, date);

    // Get booked slots (only active appointments block slots)
    // Completed, cancelled, and missed appointments free up the slot
    const bookedAppointments = db.prepare(`
        SELECT time_slot FROM appointment 
        WHERE clinic_id = ? AND date = ? AND status IN ('scheduled', 'checked_in', 'in_progress')
    `).all(clinicId, date);
    const bookedSlots = new Set(bookedAppointments.map(a => a.time_slot));

    // Get blocked time ranges
    const blocks = db.prepare(`
        SELECT start_time, end_time FROM time_block 
        WHERE clinic_id = ? AND date = ?
    `).all(clinicId, date);

    // Filter out booked and blocked slots
    const availableSlots = allSlots.filter(slot => {
        // Check if slot is booked
        if (bookedSlots.has(slot)) return false;

        // Check if slot falls within a blocked range
        const [slotHour, slotMin] = slot.split(':').map(Number);
        const slotMinutes = slotHour * 60 + slotMin;

        for (const block of blocks) {
            const [blockStartHour, blockStartMin] = block.start_time.split(':').map(Number);
            const [blockEndHour, blockEndMin] = block.end_time.split(':').map(Number);
            const blockStart = blockStartHour * 60 + blockStartMin;
            const blockEnd = blockEndHour * 60 + blockEndMin;

            if (slotMinutes >= blockStart && slotMinutes < blockEnd) {
                return false;
            }
        }

        return true;
    });

    // For today, filter out past slots
    const now = new Date();
    const today = now.toISOString().split('T')[0];

    if (date === today) {
        const currentMinutes = now.getHours() * 60 + now.getMinutes();
        return availableSlots.filter(slot => {
            const [slotHour, slotMin] = slot.split(':').map(Number);
            return (slotHour * 60 + slotMin) > currentMinutes;
        });
    }

    return availableSlots;
}

/**
 * Check if a specific slot is available
 */
function isSlotAvailable(clinicId, date, timeSlot) {
    const availableSlots = getAvailableSlots(clinicId, date);
    return availableSlots.includes(timeSlot);
}

/**
 * Get the next available slot (for walk-ins)
 */
function getNextAvailableSlot(clinicId, date) {
    const availableSlots = getAvailableSlots(clinicId, date);
    return availableSlots.length > 0 ? availableSlots[0] : null;
}

module.exports = {
    generateSlots,
    getAvailableSlots,
    isSlotAvailable,
    getNextAvailableSlot
};
