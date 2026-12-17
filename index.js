const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();

const authRoutes     = require('./routes/auth');
const propertyRoutes = require('./routes/properties');
const leadRoutes     = require('./routes/leads');
const reportRoutes   = require('./routes/reports');
const superRoutes    = require('./routes/super');

const app = express();

app.use(cors({
  origin: [
    'http://localhost:3000',
    'http://localhost:3001',          // superadmin site (local)
    'https://nivas24.online',
    'https://www.nivas24.online',
    'https://nivas-alpha.vercel.app/',   // superadmin site (live)
  ],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.options('*', cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/api/auth',       authRoutes);
app.use('/api/properties', propertyRoutes);
app.use('/api/leads',      leadRoutes);
app.use('/api/reports',    reportRoutes);
app.use('/api/super',      superRoutes);

app.get('/api/health', (req, res) => res.json({ status: 'OK' }));

mongoose
  .connect(process.env.MONGODB_URI)
  .then(() => console.log('✅ MongoDB Atlas connected'))
  .catch((err) => console.error('❌ MongoDB error:', err));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));