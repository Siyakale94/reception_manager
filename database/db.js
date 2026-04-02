const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

// Create database directory if it doesn't exist
const dbDir = path.join(__dirname);
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
}

// Initialize database
const dbPath = path.join(dbDir, 'clinic.db');
const db = new Database(dbPath);

// Enable foreign keys
db.pragma('foreign_keys = ON');

// Initialize schema
function initializeDatabase() {
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf8');

    // Split by semicolons and execute each statement
    const statements = schema.split(';').filter(s => s.trim());

    for (const statement of statements) {
        if (statement.trim()) {
            try {
                db.exec(statement);
            } catch (err) {
                // Ignore "already exists" errors for indexes
                if (!err.message.includes('already exists')) {
                    console.error('SQL Error:', err.message);
                }
            }
        }
    }

    // Migration: ensure prescription table exists in older databases
    db.exec(`
        CREATE TABLE IF NOT EXISTS prescription (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            appointment_id INTEGER,
            patient_id INTEGER NOT NULL,
            clinic_id INTEGER NOT NULL,
            diagnosis TEXT,
            medications TEXT NOT NULL,
            notes TEXT,
            follow_up_date TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (appointment_id) REFERENCES appointment(id),
            FOREIGN KEY (patient_id) REFERENCES patient(id),
            FOREIGN KEY (clinic_id) REFERENCES clinic(id)
        )
    `);

    console.log('Database initialized successfully');
}

// Initialize on module load
initializeDatabase();

module.exports = db;
