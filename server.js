const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

// Initialize Express app
const app = express();
const httpServer = createServer(app);

// Initialize Socket.IO
const io = new Server(httpServer, {
    cors: {
        origin: "*",
        methods: ["GET", "POST", "PUT", "DELETE"]
    }
});

// Middleware
app.use(cors());
app.use(express.json());

// Serve static files
app.use('/patient', express.static(path.join(__dirname, 'public/patient')));
app.use('/receptionist', express.static(path.join(__dirname, 'public/receptionist')));
app.use('/doctor', express.static(path.join(__dirname, 'public/doctor')));
app.use(express.static(path.join(__dirname, 'public')));

// Initialize database
const db = require('./database/db');

// Make io accessible to routes
app.set('io', io);

// Import routes
const patientRoutes = require('./routes/patients');
const appointmentRoutes = require('./routes/appointments');
const queueRoutes = require('./routes/queue');
const clinicRoutes = require('./routes/clinic');
const slotRoutes = require('./routes/slots');
const prescriptionRoutes = require('./routes/prescriptions');

// API routes
app.use('/api/patients', patientRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/queue', queueRoutes);
app.use('/api/clinic', clinicRoutes);
app.use('/api/slots', slotRoutes);
app.use('/api/prescriptions', prescriptionRoutes);

// Root route redirects to patient app
app.get('/', (req, res) => {
    res.redirect('/patient');
});

// Socket.IO connection handling
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);

    // Join room for specific appointment updates
    socket.on('subscribe:appointment', (appointmentId) => {
        socket.join(`appointment:${appointmentId}`);
        console.log(`Socket ${socket.id} subscribed to appointment ${appointmentId}`);
    });

    // Join room for queue updates (receptionist/doctor)
    socket.on('subscribe:queue', (clinicId) => {
        socket.join(`queue:${clinicId}`);
        console.log(`Socket ${socket.id} subscribed to queue for clinic ${clinicId}`);
    });

    // Join room for patient-specific updates
    socket.on('subscribe:patient', (patientId) => {
        socket.join(`patient:${patientId}`);
        console.log(`Socket ${socket.id} subscribed to patient ${patientId}`);
    });

    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

// Start server
const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
    console.log(`
╔════════════════════════════════════════════════════════════╗
║         CLINIC RECEPTION MANAGER - Server Running          ║
╠════════════════════════════════════════════════════════════╣
║  Patient App:       http://localhost:${PORT}/patient            ║
║  Receptionist:      http://localhost:${PORT}/receptionist       ║
║  Doctor Dashboard:  http://localhost:${PORT}/doctor             ║
╚════════════════════════════════════════════════════════════╝
    `);
});

module.exports = { app, io };
