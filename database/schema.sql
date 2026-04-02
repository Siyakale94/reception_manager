-- Clinic Reception Manager Database Schema

-- Clinic configuration
CREATE TABLE IF NOT EXISTS clinic (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    doctor_name TEXT NOT NULL,
    address TEXT,
    phone TEXT,
    slot_duration INTEGER DEFAULT 15, -- minutes per appointment
    start_time TEXT DEFAULT '09:00', -- clinic opens
    end_time TEXT DEFAULT '18:00', -- clinic closes
    break_start TEXT DEFAULT '13:00', -- lunch break start
    break_end TEXT DEFAULT '14:00', -- lunch break end
    doctor_status TEXT DEFAULT 'available', -- available, busy
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Patients
CREATE TABLE IF NOT EXISTS patient (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT UNIQUE NOT NULL,
    email TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Appointments
CREATE TABLE IF NOT EXISTS appointment (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clinic_id INTEGER NOT NULL,
    patient_id INTEGER NOT NULL,
    date TEXT NOT NULL, -- YYYY-MM-DD
    time_slot TEXT NOT NULL, -- HH:MM
    status TEXT DEFAULT 'scheduled', -- scheduled, checked_in, in_progress, completed, missed, cancelled
    type TEXT DEFAULT 'scheduled', -- scheduled, walkin
    check_in_time DATETIME,
    start_time DATETIME,
    end_time DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (clinic_id) REFERENCES clinic(id),
    FOREIGN KEY (patient_id) REFERENCES patient(id)
);

-- Time blocks (doctor off, breaks, etc.)
CREATE TABLE IF NOT EXISTS time_block (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clinic_id INTEGER NOT NULL,
    date TEXT NOT NULL, -- YYYY-MM-DD
    start_time TEXT NOT NULL, -- HH:MM
    end_time TEXT NOT NULL, -- HH:MM
    reason TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (clinic_id) REFERENCES clinic(id)
);

-- Delays added by receptionist
CREATE TABLE IF NOT EXISTS delay (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clinic_id INTEGER NOT NULL,
    date TEXT NOT NULL, -- YYYY-MM-DD
    delay_minutes INTEGER NOT NULL,
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (clinic_id) REFERENCES clinic(id)
);

-- Notification preferences
CREATE TABLE IF NOT EXISTS notification_pref (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL,
    appointment_id INTEGER NOT NULL,
    alert_before_minutes INTEGER DEFAULT 30,
    sent INTEGER DEFAULT 0, -- 0 = not sent, 1 = sent
    FOREIGN KEY (patient_id) REFERENCES patient(id),
    FOREIGN KEY (appointment_id) REFERENCES appointment(id)
);

-- Prescriptions
CREATE TABLE IF NOT EXISTS prescription (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    appointment_id INTEGER,
    patient_id INTEGER NOT NULL,
    clinic_id INTEGER NOT NULL,
    diagnosis TEXT,
    medications TEXT NOT NULL, -- JSON: [{name, dosage, frequency, duration, instructions}]
    notes TEXT,
    follow_up_date TEXT,        -- YYYY-MM-DD
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (appointment_id) REFERENCES appointment(id),
    FOREIGN KEY (patient_id) REFERENCES patient(id),
    FOREIGN KEY (clinic_id) REFERENCES clinic(id)
);

-- Create indexes for faster queries
CREATE INDEX IF NOT EXISTS idx_appointment_date ON appointment(date);
CREATE INDEX IF NOT EXISTS idx_appointment_clinic_date ON appointment(clinic_id, date);
CREATE INDEX IF NOT EXISTS idx_patient_phone ON patient(phone);
CREATE INDEX IF NOT EXISTS idx_time_block_date ON time_block(clinic_id, date);

-- Insert default clinic (for prototype - single clinic)
INSERT OR IGNORE INTO clinic (id, name, doctor_name, address, phone, slot_duration, start_time, end_time)
VALUES (1, 'Demo Clinic', 'Dr. Demo', 'Pimpri-Chinchwad, Pune', '9876543210', 15, '09:00', '18:00');
