const express = require('express');
const router = express.Router();
const db = require('../database/db');
const PDFDocument = require('pdfkit');

// ─────────────────────────────────────────────
// POST /api/prescriptions
// Doctor creates a prescription for a patient
// ─────────────────────────────────────────────
router.post('/', (req, res) => {
    try {
        const { appointmentId, patientId, clinicId = 1, diagnosis, medications, notes, followUpDate } = req.body;

        if (!patientId || !medications || !Array.isArray(medications) || medications.length === 0) {
            return res.status(400).json({ error: 'Patient ID and at least one medication are required' });
        }

        // Validate patient exists
        const patient = db.prepare('SELECT * FROM patient WHERE id = ?').get(patientId);
        if (!patient) return res.status(404).json({ error: 'Patient not found' });

        // Validate clinic exists
        const clinic = db.prepare('SELECT * FROM clinic WHERE id = ?').get(clinicId);
        if (!clinic) return res.status(404).json({ error: 'Clinic not found' });

        const medicationsJson = JSON.stringify(medications);

        const result = db.prepare(`
            INSERT INTO prescription (appointment_id, patient_id, clinic_id, diagnosis, medications, notes, follow_up_date)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            appointmentId || null,
            patientId,
            clinicId,
            diagnosis || null,
            medicationsJson,
            notes || null,
            followUpDate || null
        );

        const prescription = db.prepare('SELECT * FROM prescription WHERE id = ?').get(result.lastInsertRowid);

        res.status(201).json({
            ...prescription,
            medications: JSON.parse(prescription.medications)
        });
    } catch (error) {
        console.error('Error creating prescription:', error);
        res.status(500).json({ error: 'Failed to create prescription' });
    }
});

// ─────────────────────────────────────────────
// GET /api/prescriptions/patient/:patientId
// List all prescriptions for a patient
// ─────────────────────────────────────────────
router.get('/patient/:patientId', (req, res) => {
    try {
        const { patientId } = req.params;

        const patient = db.prepare('SELECT id FROM patient WHERE id = ?').get(patientId);
        if (!patient) return res.status(404).json({ error: 'Patient not found' });

        const prescriptions = db.prepare(`
            SELECT 
                pr.*,
                c.name AS clinic_name,
                c.doctor_name,
                c.address AS clinic_address,
                c.phone AS clinic_phone,
                p.name AS patient_name,
                p.phone AS patient_phone
            FROM prescription pr
            JOIN clinic c ON pr.clinic_id = c.id
            JOIN patient p ON pr.patient_id = p.id
            WHERE pr.patient_id = ?
            ORDER BY pr.created_at DESC
        `).all(patientId);

        const result = prescriptions.map(p => ({
            ...p,
            medications: JSON.parse(p.medications)
        }));

        res.json(result);
    } catch (error) {
        console.error('Error fetching prescriptions:', error);
        res.status(500).json({ error: 'Failed to fetch prescriptions' });
    }
});

// ─────────────────────────────────────────────
// GET /api/prescriptions/:id
// Get a single prescription (JSON)
// ─────────────────────────────────────────────
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;

        const prescription = db.prepare(`
            SELECT 
                pr.*,
                c.name AS clinic_name,
                c.doctor_name,
                c.address AS clinic_address,
                c.phone AS clinic_phone,
                p.name AS patient_name,
                p.phone AS patient_phone
            FROM prescription pr
            JOIN clinic c ON pr.clinic_id = c.id
            JOIN patient p ON pr.patient_id = p.id
            WHERE pr.id = ?
        `).get(id);

        if (!prescription) return res.status(404).json({ error: 'Prescription not found' });

        res.json({
            ...prescription,
            medications: JSON.parse(prescription.medications)
        });
    } catch (error) {
        console.error('Error fetching prescription:', error);
        res.status(500).json({ error: 'Failed to fetch prescription' });
    }
});

// ─────────────────────────────────────────────
// GET /api/prescriptions/:id/pdf
// Stream prescription as a PDF
// ─────────────────────────────────────────────
router.get('/:id/pdf', (req, res) => {
    try {
        const { id } = req.params;

        const prescription = db.prepare(`
            SELECT 
                pr.*,
                c.name AS clinic_name,
                c.doctor_name,
                c.address AS clinic_address,
                c.phone AS clinic_phone,
                p.name AS patient_name,
                p.phone AS patient_phone
            FROM prescription pr
            JOIN clinic c ON pr.clinic_id = c.id
            JOIN patient p ON pr.patient_id = p.id
            WHERE pr.id = ?
        `).get(id);

        if (!prescription) return res.status(404).json({ error: 'Prescription not found' });

        const medications = JSON.parse(prescription.medications);

        // ── PDF Generation ──────────────────────────────
        const doc = new PDFDocument({
            size: 'A4',
            margins: { top: 50, bottom: 60, left: 55, right: 55 }
        });

        const filename = `prescription_${prescription.patient_name.replace(/\s+/g, '_')}_${id}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${filename}"`);

        doc.pipe(res);

        const W = doc.page.width - 110; // usable width

        // ── HEADER: Clinic Letterhead ───────────────────
        // Left: Clinic Info | Right: Rx Symbol
        doc.rect(55, 50, W, 90).fillAndStroke('#f0f7ff', '#3b82f6');

        doc.fillColor('#1e40af').font('Helvetica-Bold').fontSize(18)
            .text(prescription.clinic_name, 75, 65, { width: W - 80 });

        doc.fillColor('#1e3a8a').font('Helvetica-Bold').fontSize(26)
            .text('℞', W - 20, 62, { width: 60, align: 'right' });

        doc.fillColor('#374151').font('Helvetica').fontSize(10)
            .text(`Dr. ${prescription.doctor_name}`, 75, 90)
            .text(prescription.clinic_address || '', 75, 104)
            .text(`📞 ${prescription.clinic_phone || ''}`, 75, 118);

        // ── DATE ISSUED ─────────────────────────────────
        const dateIssued = new Date(prescription.created_at).toLocaleDateString('en-IN', {
            day: 'numeric', month: 'long', year: 'numeric'
        });
        doc.fillColor('#6b7280').font('Helvetica').fontSize(9)
            .text(`Date: ${dateIssued}   │   Ref: RX-${String(prescription.id).padStart(5, '0')}`,
                55, 148, { width: W, align: 'right' });

        // ── PATIENT DETAILS ─────────────────────────────
        doc.rect(55, 162, W, 44).fillAndStroke('#f9fafb', '#e5e7eb');

        doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10)
            .text('Patient Name:', 70, 172)
            .text('Mobile:', 310, 172);

        doc.fillColor('#374151').font('Helvetica').fontSize(10)
            .text(prescription.patient_name, 160, 172)
            .text(`+91 ${prescription.patient_phone}`, 360, 172);

        // Age row placeholder
        doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10)
            .text('Date of Visit:', 70, 188);
        doc.fillColor('#374151').font('Helvetica').fontSize(10)
            .text(dateIssued, 160, 188);

        let yPos = 222;

        // ── DIAGNOSIS ───────────────────────────────────
        if (prescription.diagnosis) {
            doc.fillColor('#1e40af').font('Helvetica-Bold').fontSize(11)
                .text('Diagnosis / Complaints', 55, yPos);
            yPos += 18;

            doc.rect(55, yPos, W, 34).fill('#eff6ff');
            doc.fillColor('#1e3a8a').font('Helvetica').fontSize(10)
                .text(prescription.diagnosis, 68, yPos + 10, { width: W - 26, lineGap: 3 });
            yPos += 48;
        }

        // ── MEDICATIONS TABLE ───────────────────────────
        doc.fillColor('#1e40af').font('Helvetica-Bold').fontSize(11)
            .text('℞  Medications', 55, yPos);
        yPos += 16;

        // Table header
        const colX = [55, 215, 330, 400, 480];
        const colW = [155, 110, 65, 75, W - 425];

        doc.rect(55, yPos, W, 22).fill('#1e40af');
        const headers = ['Medicine Name', 'Dosage', 'Frequency', 'Duration', 'Instructions'];
        headers.forEach((h, i) => {
            doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9)
                .text(h, colX[i] + 5, yPos + 6, { width: colW[i] });
        });
        yPos += 22;

        // Table rows
        medications.forEach((med, idx) => {
            const rowH = 26;
            const bgColor = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
            doc.rect(55, yPos, W, rowH).fill(bgColor);

            // vertical dividers
            doc.strokeColor('#e5e7eb').lineWidth(0.5);
            colX.slice(1).forEach(x => {
                doc.moveTo(x, yPos).lineTo(x, yPos + rowH).stroke();
            });
            // bottom border
            doc.moveTo(55, yPos + rowH).lineTo(55 + W, yPos + rowH).stroke();

            const cells = [
                med.name || '-',
                med.dosage || '-',
                med.frequency || '-',
                med.duration || '-',
                med.instructions || '-'
            ];
            cells.forEach((val, i) => {
                doc.fillColor('#111827').font('Helvetica').fontSize(9)
                    .text(val, colX[i] + 5, yPos + 8, { width: colW[i] - 8, lineGap: 1 });
            });

            yPos += rowH;
        });

        // outer border around table body
        doc.rect(55, yPos - (medications.length * 26), W, medications.length * 26)
            .stroke('#d1d5db');

        yPos += 20;

        // ── NOTES ───────────────────────────────────────
        if (prescription.notes) {
            doc.fillColor('#1e40af').font('Helvetica-Bold').fontSize(11)
                .text('Additional Notes / Advice', 55, yPos);
            yPos += 16;

            const noteLines = Math.ceil(prescription.notes.length / 90);
            const noteHeight = Math.max(40, noteLines * 14 + 20);

            doc.rect(55, yPos, W, noteHeight).fillAndStroke('#fffbeb', '#fbbf24');
            doc.fillColor('#78350f').font('Helvetica').fontSize(10)
                .text(prescription.notes, 68, yPos + 10, { width: W - 26, lineGap: 4 });
            yPos += noteHeight + 16;
        }

        // ── FOLLOW UP ───────────────────────────────────
        if (prescription.follow_up_date) {
            const followUp = new Date(prescription.follow_up_date + 'T00:00:00')
                .toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

            doc.rect(55, yPos, W, 32).fillAndStroke('#f0fdf4', '#86efac');
            doc.fillColor('#166534').font('Helvetica-Bold').fontSize(10)
                .text('Follow-up Date:', 70, yPos + 10);
            doc.fillColor('#166534').font('Helvetica').fontSize(10)
                .text(followUp, 175, yPos + 10);
            yPos += 46;
        }

        // ── SIGNATURE ───────────────────────────────────
        const sigY = Math.max(yPos + 10, doc.page.height - 120);

        doc.moveTo(55, sigY + 40).lineTo(220, sigY + 40).stroke('#374151');
        doc.fillColor('#374151').font('Helvetica').fontSize(9)
            .text(`Dr. ${prescription.doctor_name}`, 55, sigY + 44)
            .text(prescription.clinic_name, 55, sigY + 56);

        // ── FOOTER ──────────────────────────────────────
        doc.rect(55, doc.page.height - 55, W, 28).fill('#f0f7ff');
        doc.fillColor('#6b7280').font('Helvetica').fontSize(8)
            .text(
                'This is a computer-generated prescription. Valid only when issued by the consulting physician.',
                70, doc.page.height - 47,
                { width: W - 30, align: 'center' }
            );

        doc.end();

    } catch (error) {
        console.error('Error generating PDF:', error);
        if (!res.headersSent) {
            res.status(500).json({ error: 'Failed to generate PDF' });
        }
    }
});

// ─────────────────────────────────────────────
// GET /api/prescriptions/appointment/:appointmentId
// Get prescription for a specific appointment
// ─────────────────────────────────────────────
router.get('/appointment/:appointmentId', (req, res) => {
    try {
        const { appointmentId } = req.params;

        const prescription = db.prepare(`
            SELECT 
                pr.*,
                c.name AS clinic_name,
                c.doctor_name,
                p.name AS patient_name,
                p.phone AS patient_phone
            FROM prescription pr
            JOIN clinic c ON pr.clinic_id = c.id
            JOIN patient p ON pr.patient_id = p.id
            WHERE pr.appointment_id = ?
        `).get(appointmentId);

        if (!prescription) return res.status(404).json({ error: 'No prescription found for this appointment' });

        res.json({
            ...prescription,
            medications: JSON.parse(prescription.medications)
        });
    } catch (error) {
        console.error('Error fetching prescription by appointment:', error);
        res.status(500).json({ error: 'Failed to fetch prescription' });
    }
});

module.exports = router;
