const db = require('../database/db');

/**
 * Get the current queue for a clinic on a given date
 * Returns appointments ordered by their position in the queue
 */
function getQueue(clinicId, date) {
    const appointments = db.prepare(`
        SELECT 
            a.*,
            p.name as patient_name,
            p.phone as patient_phone
        FROM appointment a
        JOIN patient p ON a.patient_id = p.id
        WHERE a.clinic_id = ? AND a.date = ? AND a.status NOT IN ('cancelled')
        ORDER BY 
            CASE a.status
                WHEN 'in_progress' THEN 0
                WHEN 'checked_in' THEN 1
                WHEN 'scheduled' THEN 2
                WHEN 'completed' THEN 3
                WHEN 'missed' THEN 4
            END,
            a.time_slot,
            a.created_at
    `).all(clinicId, date);

    return appointments;
}

/**
 * Get queue position for a specific appointment
 * Returns position among active (not completed/missed/cancelled) appointments
 */
function getQueuePosition(appointmentId) {
    const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);
    if (!appointment) return null;

    // Get all active appointments before this one
    const ahead = db.prepare(`
        SELECT COUNT(*) as count FROM appointment
        WHERE clinic_id = ? 
        AND date = ? 
        AND status IN ('in_progress', 'checked_in', 'scheduled')
        AND (
            time_slot < ? 
            OR (time_slot = ? AND created_at < ?)
        )
    `).get(
        appointment.clinic_id,
        appointment.date,
        appointment.time_slot,
        appointment.time_slot,
        appointment.created_at
    );

    // Current patient (in_progress)
    const current = db.prepare(`
        SELECT * FROM appointment
        WHERE clinic_id = ? AND date = ? AND status = 'in_progress'
        LIMIT 1
    `).get(appointment.clinic_id, appointment.date);

    return {
        position: ahead.count + 1,
        currentPatient: current ? current.id : null,
        isCurrentPatient: appointment.status === 'in_progress'
    };
}

/**
 * Calculate estimated wait time for an appointment
 * Based on average consultation time and delays
 */
function getEstimatedWaitTime(appointmentId) {
    const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);
    if (!appointment) return null;

    const clinic = db.prepare('SELECT * FROM clinic WHERE id = ?').get(appointment.clinic_id);
    if (!clinic) return null;

    // Get position info
    const positionInfo = getQueuePosition(appointmentId);
    if (!positionInfo) return null;

    // If already being treated or completed
    if (appointment.status === 'in_progress') return 0;
    if (appointment.status === 'completed' || appointment.status === 'missed') return null;

    // Base wait time: (position - 1) * slot_duration
    // Position 1 means you're next, so 0 wait after current patient
    const patientsAhead = positionInfo.position - 1;
    let waitMinutes = patientsAhead * clinic.slot_duration;

    // Add any delays for today
    const delays = db.prepare(`
        SELECT SUM(delay_minutes) as total FROM delay
        WHERE clinic_id = ? AND date = ?
    `).get(appointment.clinic_id, appointment.date);

    if (delays && delays.total) {
        waitMinutes += delays.total;
    }

    return Math.max(0, waitMinutes);
}

/**
 * Check if walk-in can be added immediately
 * Returns { canAdd: boolean, reason: string }
 */
function canAddWalkIn(clinicId) {
    const today = new Date().toISOString().split('T')[0];
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    // Check if there's a scheduled appointment in the next 10 minutes
    const upcoming = db.prepare(`
        SELECT * FROM appointment
        WHERE clinic_id = ? AND date = ? AND status = 'scheduled' AND type = 'scheduled'
    `).all(clinicId, today);

    for (const appt of upcoming) {
        const [hour, min] = appt.time_slot.split(':').map(Number);
        const apptMinutes = hour * 60 + min;

        // Scheduled appointment within next 10 minutes
        if (apptMinutes > currentMinutes && apptMinutes <= currentMinutes + 10) {
            return {
                canAdd: false,
                reason: `Scheduled appointment at ${appt.time_slot}. Walk-in must wait.`,
                waitUntil: appt.time_slot
            };
        }
    }

    return { canAdd: true, reason: 'Walk-in can be added immediately' };
}

/**
 * Check if scheduled patient is late (10+ minutes past their slot)
 */
function isPatientLate(appointmentId) {
    const appointment = db.prepare('SELECT * FROM appointment WHERE id = ?').get(appointmentId);
    if (!appointment || appointment.status !== 'scheduled') return false;

    const now = new Date();
    const today = now.toISOString().split('T')[0];

    if (appointment.date !== today) return false;

    const [hour, min] = appointment.time_slot.split(':').map(Number);
    const apptMinutes = hour * 60 + min;
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    return currentMinutes >= apptMinutes + 10;
}

/**
 * Auto-mark missed appointments (10+ minutes late without check-in)
 */
function markMissedAppointments(clinicId) {
    const today = new Date().toISOString().split('T')[0];
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    const lateAppointments = db.prepare(`
        SELECT * FROM appointment
        WHERE clinic_id = ? AND date = ? AND status = 'scheduled'
    `).all(clinicId, today);

    const missed = [];
    for (const appt of lateAppointments) {
        const [hour, min] = appt.time_slot.split(':').map(Number);
        const apptMinutes = hour * 60 + min;

        if (currentMinutes >= apptMinutes + 10) {
            db.prepare('UPDATE appointment SET status = ? WHERE id = ?').run('missed', appt.id);
            missed.push(appt.id);
        }
    }

    return missed;
}

module.exports = {
    getQueue,
    getQueuePosition,
    getEstimatedWaitTime,
    canAddWalkIn,
    isPatientLate,
    markMissedAppointments
};
