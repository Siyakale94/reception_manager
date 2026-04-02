// ============================================
// RECEPTIONIST DASHBOARD
// ============================================

const API_BASE = '/api';
let socket;
let clinicInfo = null;
let selectedDelay = null;
let selectedDate = 'today'; // 'today' or 'tomorrow'

// ============================================
// INITIALIZATION
// ============================================
document.addEventListener('DOMContentLoaded', () => {
    initializeSocket();
    setupEventListeners();
    updateDateTime();
    setInterval(updateDateTime, 1000);
    loadAllData();
});

function initializeSocket() {
    socket = io();

    socket.on('connect', () => {
        console.log('Connected to server');
        socket.emit('subscribe:queue', 1); // Subscribe to clinic 1
    });

    socket.on('queue:updated', (data) => {
        console.log('Queue updated:', data);
        loadQueue();
        loadDelay();
    });

    socket.on('doctor:status', (data) => {
        updateDoctorStatusUI(data.status);
    });
}

function setupEventListeners() {
    // Quick actions
    document.getElementById('add-walkin-btn').addEventListener('click', () => openModal('walkin-modal'));
    document.getElementById('add-delay-btn').addEventListener('click', () => openModal('delay-modal'));
    document.getElementById('add-block-btn').addEventListener('click', () => openModal('block-modal'));
    document.getElementById('refresh-btn').addEventListener('click', () => loadQueue());

    // Date tabs
    document.querySelectorAll('.date-tab').forEach(tab => {
        tab.addEventListener('click', () => selectDate(tab.dataset.date));
    });

    // Modals
    document.getElementById('confirm-walkin-btn').addEventListener('click', confirmWalkin);
    document.getElementById('confirm-delay-btn').addEventListener('click', confirmDelay);
    document.getElementById('confirm-block-btn').addEventListener('click', confirmBlock);

    // Delay buttons
    document.querySelectorAll('.delay-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.delay-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            selectedDelay = parseInt(btn.dataset.minutes);
            document.getElementById('custom-delay').value = '';
        });
    });

    document.getElementById('custom-delay').addEventListener('input', (e) => {
        if (e.target.value) {
            selectedDelay = parseInt(e.target.value);
            document.querySelectorAll('.delay-btn').forEach(b => b.classList.remove('active'));
        }
    });
}

function selectDate(dateType) {
    selectedDate = dateType;
    document.querySelectorAll('.date-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.date === dateType);
    });
    loadQueue();
}

function updateDateTime() {
    const now = new Date();
    document.getElementById('current-date').textContent = now.toLocaleDateString('en-IN', {
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric'
    });
    document.getElementById('current-time').textContent = now.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
}

async function loadAllData() {
    await Promise.all([
        loadClinicInfo(),
        loadQueue(),
        loadDelay(),
        loadBlocks(),
        loadDoctorStatus()
    ]);
}

// ============================================
// DOCTOR STATUS
// ============================================
async function loadDoctorStatus() {
    try {
        const response = await fetch(`${API_BASE}/clinic/doctor-status`);
        const data = await response.json();
        updateDoctorStatusUI(data.status);
    } catch (error) {
        console.error('Error loading doctor status:', error);
    }
}

function updateDoctorStatusUI(status) {
    const card = document.getElementById('doctor-status-card');
    const icon = document.getElementById('doctor-status-icon');
    const value = document.getElementById('doctor-status-value');

    if (status === 'available') {
        card.classList.remove('busy');
        icon.textContent = '🟢';
        value.textContent = 'Available';
    } else {
        card.classList.add('busy');
        icon.textContent = '🔴';
        value.textContent = 'Busy';
    }
}

// ============================================
// DATA LOADING
// ============================================
async function loadClinicInfo() {
    try {
        const response = await fetch(`${API_BASE}/clinic/settings`);
        clinicInfo = await response.json();

        document.getElementById('slot-duration').textContent = `${clinicInfo.slot_duration} mins`;
        document.getElementById('clinic-hours').textContent =
            `${formatTime(clinicInfo.start_time)} - ${formatTime(clinicInfo.end_time)}`;
    } catch (error) {
        console.error('Failed to load clinic info:', error);
    }
}

async function loadQueue() {
    const date = getDateString(selectedDate);

    try {
        const response = await fetch(`${API_BASE}/queue?date=${date}`);
        const queue = await response.json();

        renderQueue(queue);
        updateStats(queue);
        updateCurrentPatient(queue);
    } catch (error) {
        console.error('Failed to load queue:', error);
    }
}

function getDateString(dateType) {
    const date = new Date();
    if (dateType === 'tomorrow') {
        date.setDate(date.getDate() + 1);
    }
    return date.toISOString().split('T')[0];
}

async function loadDelay() {
    try {
        const response = await fetch(`${API_BASE}/clinic/delay`);
        const data = await response.json();

        const banner = document.getElementById('delay-banner');
        if (data.totalDelayMinutes > 0) {
            document.getElementById('total-delay').textContent = data.totalDelayMinutes;
            banner.classList.remove('hidden');
        } else {
            banner.classList.add('hidden');
        }
    } catch (error) {
        console.error('Failed to load delay:', error);
    }
}

async function loadBlocks() {
    const today = new Date().toISOString().split('T')[0];

    try {
        const response = await fetch(`${API_BASE}/clinic/blocks?date=${today}`);
        const blocks = await response.json();

        const container = document.getElementById('blocks-list');
        if (blocks.length === 0) {
            container.innerHTML = '<p class="empty-text">No time blocks today</p>';
            return;
        }

        container.innerHTML = blocks.map(block => `
            <div class="block-item">
                <div>
                    <span class="time">${formatTime(block.start_time)} - ${formatTime(block.end_time)}</span>
                    ${block.reason ? `<span class="reason"> · ${block.reason}</span>` : ''}
                </div>
                <button class="delete-btn" onclick="deleteBlock(${block.id})">×</button>
            </div>
        `).join('');
    } catch (error) {
        console.error('Failed to load blocks:', error);
    }
}

// ============================================
// RENDERING
// ============================================
function renderQueue(queue) {
    const container = document.getElementById('queue-list');
    const emptyState = document.getElementById('empty-queue');
    const emptyText = document.getElementById('empty-queue-text');

    // Filter to show active appointments
    const activeQueue = queue.filter(appt =>
        ['scheduled', 'checked_in', 'in_progress', 'completed', 'missed'].includes(appt.status)
    );

    if (activeQueue.length === 0) {
        container.innerHTML = '';
        emptyText.textContent = selectedDate === 'tomorrow'
            ? 'No appointments scheduled for tomorrow'
            : 'No appointments for today';
        emptyState.classList.remove('hidden');
        return;
    }

    emptyState.classList.add('hidden');

    container.innerHTML = activeQueue.map((appt, index) => `
        <div class="queue-item ${appt.status}" data-id="${appt.id}">
            <div class="queue-number">${appt.status === 'in_progress' ? '🩺' : index + 1}</div>
            <div class="patient-details">
                <div class="patient-name">${appt.patient_name}</div>
                <div class="patient-meta">
                    <span>📱 ${appt.patient_phone}</span>
                    <span>🕐 ${formatTime(appt.time_slot)}</span>
                    <span class="type-tag ${appt.type}">${appt.type}</span>
                </div>
            </div>
            <div class="queue-actions">
                ${renderActionButtons(appt)}
            </div>
        </div>
    `).join('');
}

function renderActionButtons(appt) {
    switch (appt.status) {
        case 'scheduled':
            return `
                <button class="btn-queue checkin" onclick="checkIn(${appt.id})">Check In</button>
                <button class="btn-queue missed" onclick="markMissed(${appt.id})">Missed</button>
            `;
        case 'checked_in':
            return `
                <button class="btn-queue start" onclick="startTreatment(${appt.id})">Start</button>
                <button class="btn-queue missed" onclick="markMissed(${appt.id})">Missed</button>
            `;
        case 'in_progress':
            return `
                <button class="btn-queue complete" onclick="complete(${appt.id})">Complete</button>
            `;
        case 'completed':
            return `<span class="status-tag completed">Completed</span>`;
        case 'missed':
            return `<span class="status-tag missed">Missed</span>`;
        default:
            return '';
    }
}

function updateStats(queue) {
    const waiting = queue.filter(a => ['scheduled', 'checked_in'].includes(a.status)).length;
    const completed = queue.filter(a => a.status === 'completed').length;

    document.getElementById('waiting-count').textContent = waiting;
    document.getElementById('completed-count').textContent = completed;
}

function updateCurrentPatient(queue) {
    const current = queue.find(a => a.status === 'in_progress');
    const container = document.getElementById('current-patient-info');

    if (current) {
        container.innerHTML = `
            <div class="name">${current.patient_name}</div>
            <div class="time">Since ${formatTime(current.time_slot)}</div>
        `;
    } else {
        container.innerHTML = '<span class="empty-text">No patient currently</span>';
    }
}

// ============================================
// QUEUE ACTIONS
// ============================================
async function checkIn(appointmentId) {
    try {
        await fetch(`${API_BASE}/queue/${appointmentId}/checkin`, { method: 'PUT' });
        showToast('Patient checked in');
        loadQueue();
    } catch (error) {
        console.error('Check-in failed:', error);
        showToast('Failed to check in');
    }
}

async function startTreatment(appointmentId) {
    try {
        await fetch(`${API_BASE}/queue/${appointmentId}/start`, { method: 'PUT' });
        showToast('Treatment started');
        loadQueue();
    } catch (error) {
        console.error('Start failed:', error);
        showToast('Failed to start treatment');
    }
}

async function complete(appointmentId) {
    try {
        await fetch(`${API_BASE}/queue/${appointmentId}/complete`, { method: 'PUT' });
        showToast('Appointment completed');
        loadQueue();
    } catch (error) {
        console.error('Complete failed:', error);
        showToast('Failed to complete');
    }
}

async function markMissed(appointmentId) {
    if (!confirm('Mark this patient as missed?')) return;

    try {
        await fetch(`${API_BASE}/queue/${appointmentId}/missed`, { method: 'PUT' });
        showToast('Marked as missed');
        loadQueue();
    } catch (error) {
        console.error('Mark missed failed:', error);
        showToast('Failed to mark as missed');
    }
}

// ============================================
// WALK-IN
// ============================================
async function confirmWalkin() {
    const phone = document.getElementById('walkin-phone').value.trim();
    const name = document.getElementById('walkin-name').value.trim();

    if (!phone || phone.length !== 10) {
        showToast('Please enter a valid 10-digit phone number');
        return;
    }

    if (!name) {
        showToast('Please enter patient name');
        return;
    }

    try {
        // First create/get patient
        const patientRes = await fetch(`${API_BASE}/patients`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, name })
        });
        const patient = await patientRes.json();

        // Add as walk-in
        const response = await fetch(`${API_BASE}/queue/walkin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ patientId: patient.id })
        });

        const result = await response.json();

        closeModal('walkin-modal');
        document.getElementById('walkin-phone').value = '';
        document.getElementById('walkin-name').value = '';

        if (result.walkInWarning) {
            showToast('Walk-in added with warning: ' + result.walkInWarning);
        } else {
            showToast('Walk-in patient added to queue');
        }

        loadQueue();
    } catch (error) {
        console.error('Walk-in failed:', error);
        showToast('Failed to add walk-in');
    }
}

// ============================================
// DELAY
// ============================================
async function confirmDelay() {
    const customDelay = document.getElementById('custom-delay').value;
    const minutes = customDelay ? parseInt(customDelay) : selectedDelay;

    if (!minutes || minutes < 1) {
        showToast('Please select or enter delay minutes');
        return;
    }

    try {
        await fetch(`${API_BASE}/clinic/delay`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ delayMinutes: minutes })
        });

        closeModal('delay-modal');
        selectedDelay = null;
        document.getElementById('custom-delay').value = '';
        document.querySelectorAll('.delay-btn').forEach(b => b.classList.remove('active'));

        showToast(`Added ${minutes} minutes delay`);
        loadDelay();
    } catch (error) {
        console.error('Add delay failed:', error);
        showToast('Failed to add delay');
    }
}

// ============================================
// TIME BLOCKS
// ============================================
async function confirmBlock() {
    const dateType = document.getElementById('block-date').value;
    const startTime = document.getElementById('block-start').value;
    const endTime = document.getElementById('block-end').value;
    const reason = document.getElementById('block-reason').value;

    if (!startTime || !endTime) {
        showToast('Please enter start and end time');
        return;
    }

    const date = dateType === 'tomorrow'
        ? new Date(Date.now() + 86400000).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0];

    try {
        await fetch(`${API_BASE}/clinic/block`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ date, startTime, endTime, reason })
        });

        closeModal('block-modal');
        showToast('Time blocked successfully');
        loadBlocks();
    } catch (error) {
        console.error('Block failed:', error);
        showToast('Failed to block time');
    }
}

async function deleteBlock(blockId) {
    if (!confirm('Remove this time block?')) return;

    try {
        await fetch(`${API_BASE}/clinic/block/${blockId}`, { method: 'DELETE' });
        showToast('Block removed');
        loadBlocks();
    } catch (error) {
        console.error('Delete block failed:', error);
        showToast('Failed to remove block');
    }
}

// ============================================
// UI HELPERS
// ============================================
function openModal(modalId) {
    document.getElementById(modalId).classList.remove('hidden');
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.add('hidden');
}

function showToast(message) {
    const toast = document.getElementById('toast');
    document.getElementById('toast-message').textContent = message;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 3000);
}

function formatTime(timeStr) {
    if (!timeStr) return '--';
    const [hours, mins] = timeStr.split(':');
    const h = parseInt(hours);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${mins} ${ampm}`;
}

// Make functions globally available
window.checkIn = checkIn;
window.startTreatment = startTreatment;
window.complete = complete;
window.markMissed = markMissed;
window.deleteBlock = deleteBlock;
window.closeModal = closeModal;
