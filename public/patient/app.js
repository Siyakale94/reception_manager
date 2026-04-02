// ============================================
// CLINIC QUEUE - PATIENT APP
// ============================================

const API_BASE = '/api';
let socket;
let currentPatient = null;
let currentAppointment = null;
let selectedSlot = null;
let clinicInfo = null;
let isRescheduling = false; // Track if user is rescheduling an existing appointment
let deferredPrompt; // PWA Install Prompt

// ============================================
// INITIALIZATION
// ============================================
document.addEventListener('DOMContentLoaded', () => {
    initializeSocket();
    setupEventListeners();
    checkExistingSession();
    loadClinicInfo();
    loadClinicInfo();
    loadDoctorStatus();
    setupPWA();
});

function setupPWA() {
    // Register Service Worker
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/service-worker.js')
            .then(reg => console.log('Service Worker Registered'))
            .catch(err => console.log('Service Worker Error', err));
    }

    // Handle Install Prompt
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;

        const landingBtn = document.getElementById('install-btn-landing');
        const headerBtn = document.getElementById('install-btn-header');

        if (landingBtn) landingBtn.classList.remove('hidden');
        if (headerBtn) headerBtn.classList.remove('hidden');
    });

    // Install Button Actions
    const installAction = async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        console.log(`User response to the install prompt: ${outcome}`);
        deferredPrompt = null;

        document.getElementById('install-btn-landing').classList.add('hidden');
        document.getElementById('install-btn-header').classList.add('hidden');
    };

    document.getElementById('install-btn-landing').addEventListener('click', installAction);
    document.getElementById('install-btn-header').addEventListener('click', installAction);
}

function initializeSocket() {
    socket = io();

    socket.on('connect', () => {
        console.log('Connected to server');
        if (currentPatient) {
            socket.emit('subscribe:patient', currentPatient.id);
        }
    });

    socket.on('queue:updated', (data) => {
        console.log('Queue updated:', data);
        if (currentAppointment) {
            loadQueueStatus();
        }
    });

    socket.on('notification', (data) => {
        console.log('Notification received:', data);
        showNotification(data);
    });

    socket.on('doctor:status', (data) => {
        updateDoctorStatusUI(data.status, data.doctorName);
    });
}

function setupEventListeners() {
    // Login
    document.getElementById('login-btn').addEventListener('click', handleLogin);
    document.getElementById('phone').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') document.getElementById('name').focus();
    });
    document.getElementById('name').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleLogin();
    });

    // Logout
    document.getElementById('logout-btn').addEventListener('click', handleLogout);

    // Tabs
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Date selection
    document.querySelectorAll('.date-btn').forEach(btn => {
        btn.addEventListener('click', () => selectDate(btn.dataset.date));
    });

    // Alert options
    document.querySelectorAll('.alert-btn').forEach(btn => {
        btn.addEventListener('click', () => setAlertPreference(parseInt(btn.dataset.minutes)));
    });

    // Booking confirmation
    document.getElementById('confirm-booking-btn').addEventListener('click', confirmBooking);

    // Appointment actions
    document.getElementById('reschedule-btn').addEventListener('click', handleReschedule);
    document.getElementById('cancel-btn').addEventListener('click', handleCancel);
}

async function checkExistingSession() {
    const savedPatient = localStorage.getItem('clinicQueue_patient');
    if (savedPatient) {
        const patient = JSON.parse(savedPatient);
        try {
            // Verify patient exists on server
            const response = await fetch(`${API_BASE}/patients/${patient.id}`);
            if (response.ok) {
                currentPatient = await response.json();
                // Update local storage in case details changed
                localStorage.setItem('clinicQueue_patient', JSON.stringify(currentPatient));
                showMainScreen();
                loadPatientData();
            } else {
                console.log('Session invalid, logging out');
                handleLogout();
            }
        } catch (error) {
            console.error('Session check failed:', error);
            // If network error, we might want to allow offline access if PWA
            // But for now, if we can't reach server, we can't book anyway.
            // To be safe against the FK error, we assume invalid if we can't verify, 
            // OR we could check if error is specifically 404 in the response block above.
            // If it's a network error, `fetch` throws.

            // If it is a network error, we might still want to let them see the UI.
            // But the error reported is foreign key constraint, which means they ARE connected.

            // For robust offline support, we should distinguish between NetworkError and 404.
            // Since we are fixing a specific bug where they ARE connected but ID is wrong:
            // The 404 case is handled in `if (response.ok)`. 
            // This catch block treats network errors. 
            // We can trust the stored patient for offline view, but the foreign key error happens on POST.
            // So, let's keep the offline capability:

            currentPatient = patient;
            showMainScreen();
            loadPatientData();
        }
    }
}

async function loadClinicInfo() {
    try {
        const response = await fetch(`${API_BASE}/clinic/settings`);
        clinicInfo = await response.json();
    } catch (error) {
        console.error('Failed to load clinic info:', error);
    }
}

async function loadDoctorStatus() {
    try {
        const response = await fetch(`${API_BASE}/clinic/doctor-status`);
        const data = await response.json();
        updateDoctorStatusUI(data.status, data.doctorName);
    } catch (error) {
        console.error('Error loading doctor status:', error);
    }
}

function updateDoctorStatusUI(status, doctorName) {
    const banner = document.getElementById('doctor-status-banner');
    const icon = document.getElementById('patient-doctor-icon');
    const name = document.getElementById('patient-doctor-name');
    const statusText = document.getElementById('patient-doctor-status');

    if (doctorName) {
        name.textContent = doctorName;
    }

    if (status === 'available') {
        banner.classList.remove('busy');
        icon.textContent = '🟢';
        statusText.textContent = 'Available Now';
    } else {
        banner.classList.add('busy');
        icon.textContent = '🔴';
        statusText.textContent = 'Busy Now';
    }
}

// ============================================
// AUTHENTICATION
// ============================================
async function handleLogin() {
    const phone = document.getElementById('phone').value.trim();
    const name = document.getElementById('name').value.trim();

    if (!phone || phone.length !== 10) {
        showToast('Please enter a valid 10-digit mobile number');
        return;
    }

    if (!name) {
        showToast('Please enter your name');
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/patients`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, name })
        });

        if (!response.ok) throw new Error('Login failed');

        currentPatient = await response.json();
        localStorage.setItem('clinicQueue_patient', JSON.stringify(currentPatient));

        showMainScreen();
        loadPatientData();

        // Subscribe to patient updates
        socket.emit('subscribe:patient', currentPatient.id);

    } catch (error) {
        console.error('Login error:', error);
        showToast('Login failed. Please try again.');
    }
}

function handleLogout() {
    localStorage.removeItem('clinicQueue_patient');
    currentPatient = null;
    currentAppointment = null;

    document.getElementById('phone').value = '';
    document.getElementById('name').value = '';

    document.getElementById('main-screen').classList.remove('active');
    document.getElementById('login-screen').classList.add('active');
}

function showMainScreen() {
    document.getElementById('login-screen').classList.remove('active');
    document.getElementById('main-screen').classList.add('active');
    document.getElementById('user-name').textContent = currentPatient.name;

    // Load initial data
    selectDate('today');
}

// ============================================
// DATA LOADING
// ============================================
async function loadPatientData() {
    await Promise.all([
        loadTodayAppointment(),
        loadHistory()
    ]);
}

async function loadTodayAppointment() {
    const today = getDateString('today');
    const tomorrow = getDateString('tomorrow');

    try {
        const response = await fetch(`${API_BASE}/appointments/patient/${currentPatient.id}`);
        const appointments = await response.json();

        // Find active appointment for today or tomorrow
        const activeAppt = appointments.find(appt =>
            (appt.date === today || appt.date === tomorrow) &&
            ['scheduled', 'checked_in', 'in_progress'].includes(appt.status)
        );

        if (activeAppt) {
            currentAppointment = activeAppt;
            socket.emit('subscribe:appointment', activeAppt.id);
            loadQueueStatus();
            switchTab('status');
        } else {
            currentAppointment = null;
            showNoAppointment();
        }
    } catch (error) {
        console.error('Failed to load appointments:', error);
    }
}

async function loadQueueStatus() {
    if (!currentAppointment) return;

    try {
        const response = await fetch(`${API_BASE}/queue/${currentAppointment.id}/status`);
        const status = await response.json();

        updateQueueDisplay(status);
    } catch (error) {
        console.error('Failed to load queue status:', error);
    }
}

async function loadHistory() {
    try {
        const response = await fetch(`${API_BASE}/patients/${currentPatient.id}/history`);
        const history = await response.json();

        const container = document.getElementById('history-list');
        const noHistory = document.getElementById('no-history');

        // Filter to show only completed/missed/cancelled
        const pastAppointments = history.filter(appt =>
            ['completed', 'missed', 'cancelled'].includes(appt.status)
        );

        if (pastAppointments.length === 0) {
            container.innerHTML = '';
            noHistory.classList.remove('hidden');
            return;
        }

        noHistory.classList.add('hidden');
        container.innerHTML = pastAppointments.map(appt => `
            <div class="history-item">
                <div class="date">${formatDate(appt.date)}</div>
                <div class="time">${formatTime(appt.time_slot)}</div>
                <span class="status-tag ${appt.status}">${appt.status}</span>
            </div>
        `).join('');
    } catch (error) {
        console.error('Failed to load history:', error);
    }
}

// ============================================
// SLOT BOOKING
// ============================================
async function loadSlots(date) {
    const dateStr = getDateString(date);
    document.getElementById('selected-date-label').textContent = formatDate(dateStr);

    try {
        const response = await fetch(`${API_BASE}/slots?date=${dateStr}`);
        const data = await response.json();

        const grid = document.getElementById('slots-grid');
        const noSlots = document.getElementById('no-slots');

        if (data.slots.length === 0 || data.availableCount === 0) {
            grid.innerHTML = '';
            noSlots.classList.remove('hidden');
            return;
        }

        noSlots.classList.add('hidden');
        grid.innerHTML = data.slots.map(slot => `
            <button class="slot-btn ${!slot.available ? 'booked' : ''}" 
                    data-time="${slot.time}" 
                    data-date="${dateStr}"
                    ${!slot.available ? 'disabled' : ''}>
                ${formatTime(slot.time)}
            </button>
        `).join('');

        // Add click handlers
        grid.querySelectorAll('.slot-btn:not(:disabled)').forEach(btn => {
            btn.addEventListener('click', () => selectSlot(btn.dataset.time, btn.dataset.date));
        });
    } catch (error) {
        console.error('Failed to load slots:', error);
        showToast('Failed to load time slots');
    }
}

function selectDate(dateType) {
    document.querySelectorAll('.date-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.date === dateType);
    });
    loadSlots(dateType);
}

function selectSlot(time, date) {
    selectedSlot = { time, date };

    // Update modal
    document.getElementById('modal-date').textContent = formatDate(date);
    document.getElementById('modal-time').textContent = formatTime(time);
    document.getElementById('modal-doctor').textContent = clinicInfo?.doctor_name || 'Doctor';

    // Show modal
    document.getElementById('booking-modal').classList.remove('hidden');
}

async function confirmBooking() {
    if (!selectedSlot) return;

    // Extract slot data immediately before any async operations
    const slotDate = selectedSlot.date;
    const slotTime = selectedSlot.time;
    const alertBefore = parseInt(document.getElementById('alert-before').value);

    // Store the old appointment ID if we're rescheduling
    const oldAppointmentId = isRescheduling ? currentAppointment?.id : null;

    // Clear selectedSlot early to prevent any race conditions
    selectedSlot = null;

    try {
        // If rescheduling, cancel the old appointment first
        if (oldAppointmentId) {
            const cancelResponse = await fetch(`${API_BASE}/appointments/${oldAppointmentId}`, {
                method: 'DELETE'
            });

            if (!cancelResponse.ok) {
                throw new Error('Failed to cancel old appointment');
            }
        }

        // Create the new appointment
        const response = await fetch(`${API_BASE}/appointments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                patientId: currentPatient.id,
                date: slotDate,
                timeSlot: slotTime,
                alertBeforeMinutes: alertBefore
            })
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Booking failed');
        }

        currentAppointment = await response.json();

        closeModal();
        showToast(isRescheduling ? 'Appointment rescheduled successfully!' : 'Appointment booked successfully!');

        // Reset rescheduling flag
        isRescheduling = false;

        // Subscribe and switch to status view
        socket.emit('subscribe:appointment', currentAppointment.id);
        loadQueueStatus();
        switchTab('status');

        // Refresh slots for the date that was booked
        loadSlots(slotDate === getDateString('today') ? 'today' : 'tomorrow');

        // Also refresh history
        loadHistory();

    } catch (error) {
        console.error('Booking error:', error);
        showToast(error.message || 'Failed to book appointment');
        isRescheduling = false; // Reset flag on error too
    }
}

// ============================================
// QUEUE STATUS
// ============================================
function updateQueueDisplay(status) {
    const noAppt = document.getElementById('no-appointment');
    const queueStatus = document.getElementById('queue-status');

    noAppt.classList.add('hidden');
    queueStatus.classList.remove('hidden');

    document.getElementById('position-number').textContent =
        status.isCurrentPatient ? '🩺' : `#${status.queuePosition || '-'}`;
    document.getElementById('appt-time').textContent =
        formatTime(currentAppointment.time_slot);
    document.getElementById('wait-time').textContent =
        status.isCurrentPatient ? 'Your turn!' :
            status.estimatedWaitMinutes !== null ? `~${status.estimatedWaitMinutes} mins` : '--';

    const statusBadge = document.getElementById('appt-status');
    statusBadge.textContent = formatStatus(status.status);
    statusBadge.className = `value status-badge ${status.status}`;

    // Current patient info
    const currentPatientEl = document.getElementById('current-patient');
    if (status.currentPatient && !status.isCurrentPatient) {
        currentPatientEl.style.display = 'block';
        document.getElementById('current-patient-name').textContent =
            status.currentPatient.patient_name || 'Patient';
    } else {
        currentPatientEl.style.display = 'none';
    }
}

function showNoAppointment() {
    document.getElementById('no-appointment').classList.remove('hidden');
    document.getElementById('queue-status').classList.add('hidden');
}

async function setAlertPreference(minutes) {
    if (!currentAppointment) return;

    document.querySelectorAll('.alert-btn').forEach(btn => {
        btn.classList.toggle('active', parseInt(btn.dataset.minutes) === minutes);
    });

    try {
        await fetch(`${API_BASE}/appointments/${currentAppointment.id}/notification`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ alertBeforeMinutes: minutes })
        });
        showToast(`You'll be notified ${minutes} minutes before your turn`);
    } catch (error) {
        console.error('Failed to set notification:', error);
    }
}

async function handleReschedule() {
    if (!currentAppointment) return;

    // Set rescheduling flag so confirmBooking knows to cancel old appointment
    isRescheduling = true;
    showToast('Select a new time slot to reschedule');
    switchTab('book');
}

async function handleCancel() {
    if (!currentAppointment) return;

    if (!confirm('Are you sure you want to cancel this appointment?')) return;

    try {
        await fetch(`${API_BASE}/appointments/${currentAppointment.id}`, {
            method: 'DELETE'
        });

        showToast('Appointment cancelled');
        currentAppointment = null;
        showNoAppointment();
        loadHistory();

    } catch (error) {
        console.error('Cancel error:', error);
        showToast('Failed to cancel appointment');
    }
}

// ============================================
// UI HELPERS
// ============================================
function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.toggle('active', content.id === `${tabName}-tab`);
    });

    // Refresh data when switching to status
    if (tabName === 'status' && currentAppointment) {
        loadQueueStatus();
    }
    // Load prescriptions when switching to rx tab
    if (tabName === 'rx') {
        loadPrescriptions();
    }
}

function closeModal() {
    document.getElementById('booking-modal').classList.add('hidden');
    selectedSlot = null;
    isRescheduling = false; // Reset rescheduling state when modal is closed
}

function showToast(message) {
    const toast = document.getElementById('toast');
    document.getElementById('toast-message').textContent = message;
    toast.classList.remove('hidden');

    setTimeout(() => toast.classList.add('hidden'), 3000);
}

function showNotification(data) {
    // Browser notification
    if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Clinic Queue', {
            body: data.message,
            icon: '/patient/icon-192.png'
        });
    }

    // In-app toast
    showToast(data.message);

    // Refresh queue status
    if (currentAppointment) {
        loadQueueStatus();
    }
}

// ============================================
// UTILITY FUNCTIONS
// ============================================
function getDateString(type) {
    const date = new Date();
    if (type === 'tomorrow') {
        date.setDate(date.getDate() + 1);
    }
    return date.toISOString().split('T')[0];
}

function formatDate(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    const today = new Date();
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    if (dateStr === today.toISOString().split('T')[0]) {
        return 'Today, ' + date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    }
    if (dateStr === tomorrow.toISOString().split('T')[0]) {
        return 'Tomorrow, ' + date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    }
    return date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

function formatTime(timeStr) {
    const [hours, mins] = timeStr.split(':');
    const h = parseInt(hours);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${mins} ${ampm}`;
}

function formatStatus(status) {
    const statusMap = {
        scheduled: 'Scheduled',
        checked_in: 'Checked In',
        in_progress: 'With Doctor',
        completed: 'Completed',
        missed: 'Missed',
        cancelled: 'Cancelled'
    };
    return statusMap[status] || status;
}

// Request notification permission
if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
}

// Make function available globally for onclick handlers
window.switchTab = switchTab;
window.closeModal = closeModal;

// ============================================
// PRESCRIPTIONS
// ============================================

async function loadPrescriptions() {
    if (!currentPatient) return;

    const list = document.getElementById('rx-list');
    const noRx = document.getElementById('no-rx');
    const loading = document.getElementById('rx-loading');

    list.innerHTML = '';
    noRx.classList.add('hidden');
    loading.classList.remove('hidden');

    try {
        const response = await fetch(`${API_BASE}/prescriptions/patient/${currentPatient.id}`);
        const prescriptions = await response.json();

        loading.classList.add('hidden');

        if (!Array.isArray(prescriptions) || prescriptions.length === 0) {
            noRx.classList.remove('hidden');
            return;
        }

        list.innerHTML = prescriptions.map(rx => {
            const date = new Date(rx.created_at).toLocaleDateString('en-IN', {
                day: 'numeric', month: 'short', year: 'numeric'
            });

            const medNames = rx.medications.slice(0, 3).map(m => m.name).join(', ');
            const extraCount = rx.medications.length > 3 ? ` +${rx.medications.length - 3} more` : '';

            const followUp = rx.follow_up_date
                ? `<div class="rx-card-followup">📅 Follow-up: ${new Date(rx.follow_up_date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</div>`
                : '';

            return `
                <div class="rx-card" onclick="downloadPrescription(${rx.id})">
                    <div class="rx-card-top">
                        <div class="rx-card-left">
                            <span class="rx-card-symbol">℞</span>
                            <div>
                                <div class="rx-card-doctor">Dr. ${rx.doctor_name}</div>
                                <div class="rx-card-clinic">${rx.clinic_name}</div>
                            </div>
                        </div>
                        <div class="rx-card-right">
                            <span class="rx-card-date">${date}</span>
                            <span class="rx-pdf-btn">⬇ PDF</span>
                        </div>
                    </div>

                    ${rx.diagnosis ? `<div class="rx-card-diagnosis">🩺 ${rx.diagnosis}</div>` : ''}

                    <div class="rx-card-meds">
                        <span class="rx-meds-label">💊</span>
                        <span class="rx-meds-text">${medNames}${extraCount}</span>
                    </div>

                    ${followUp}
                </div>
            `;
        }).join('');

    } catch (error) {
        loading.classList.add('hidden');
        console.error('Error loading prescriptions:', error);
        noRx.classList.remove('hidden');
    }
}

function downloadPrescription(rxId) {
    window.open(`${API_BASE}/prescriptions/${rxId}/pdf`, '_blank');
}

window.downloadPrescription = downloadPrescription;
