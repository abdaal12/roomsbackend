const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const Property = require('../models/Property');
const LeadRequest = require('../models/LeadRequest');
const Report = require('../models/Report');
const { protect, superOnly } = require('../middleware/auth');
const { deleteFromCloudinary } = require('../utils/cloudinary');

// ── LOGIN (public, but only superadmins can pass) ────────────────────────────
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    const admin = await Admin.findOne({
      email: String(email).toLowerCase().trim(),
    }).select('+password');

    // Same message for every failure so nothing leaks
    if (
      !admin ||
      admin.role !== 'superadmin' ||
      admin.isActive === false ||
      !(await admin.comparePassword(password))
    ) {
      return res.status(401).json({ message: 'Incorrect email or password.' });
    }

    const token = jwt.sign({ id: admin._id }, process.env.JWT_SECRET, {
      expiresIn: '1d',
    });

    res.json({
      token,
      admin: { _id: admin._id, name: admin.name, email: admin.email, role: admin.role },
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── EVERYTHING BELOW REQUIRES A SUPERADMIN ───────────────────────────────────
router.use(protect, superOnly);

// GET /api/super/me
router.get('/me', (req, res) => {
  const { _id, name, email, role } = req.admin;
  res.json({ _id, name, email, role });
});

// GET /api/super/stats
router.get('/stats', async (req, res) => {
  try {
    const notSuper = { role: { $ne: 'superadmin' } };

    const [
      admins, activeAdmins, properties, available, unassigned,
      leads, newLeads, urgentLeads, reports, newReports,
    ] = await Promise.all([
      Admin.countDocuments(notSuper),
      Admin.countDocuments({ ...notSuper, isActive: { $ne: false } }),
      Property.countDocuments(),
      Property.countDocuments({ isAvailable: true }),
      Property.countDocuments({ createdBy: null }),
      LeadRequest.countDocuments(),
      LeadRequest.countDocuments({ status: 'new' }),
      LeadRequest.countDocuments({ type: 'urgent' }),
      Report.countDocuments(),
      Report.countDocuments({ status: 'new' }),
    ]);

    res.json({
      admins, activeAdmins, properties, available, unassigned,
      leads, newLeads, urgentLeads, reports, newReports,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════
// ADMINS
// ══════════════════════════════════════════════════════════════════

// GET /api/super/admins
router.get('/admins', async (req, res) => {
  try {
    const admins = await Admin.find({ role: { $ne: 'superadmin' } }).sort({
      createdAt: -1,
    });

    const counts = await Property.aggregate([
      { $group: { _id: '$createdBy', count: { $sum: 1 } } },
    ]);
    const countMap = {};
    counts.forEach((c) => {
      if (c._id) countMap[String(c._id)] = c.count;
    });

    res.json(
      admins.map((a) => ({
        _id: a._id,
        name: a.name,
        email: a.email,
        isActive: a.isActive !== false,
        createdAt: a.createdAt,
        propertyCount: countMap[String(a._id)] || 0,
      }))
    );
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/super/admins: create an admin account
router.post('/admins', async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Name, email and password are required.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters.' });
    }

    const existing = await Admin.findOne({ email: String(email).toLowerCase().trim() });
    if (existing) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    const admin = await Admin.create({ name, email, password, role: 'admin' });

    res.status(201).json({
      _id: admin._id,
      name: admin.name,
      email: admin.email,
      isActive: true,
      createdAt: admin.createdAt,
      propertyCount: 0,
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// PATCH /api/super/admins/:id/status: activate / deactivate (toggle)
// PATCH /api/super/admins/:id/status: set active / deactivated explicitly
router.patch('/admins/:id/status', async (req, res) => {
  try {
    if (typeof req.body.isActive !== 'boolean') {
      return res.status(400).json({ message: 'isActive (true or false) is required.' });
    }

    const admin = await Admin.findOneAndUpdate(
      { _id: req.params.id, role: { $ne: 'superadmin' } },
      { $set: { isActive: req.body.isActive } },
      { new: true }
    );
    if (!admin) return res.status(404).json({ message: 'Admin not found.' });

    res.json({ _id: admin._id, isActive: admin.isActive });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// PATCH /api/super/admins/:id/password: reset password
router.patch('/admins/:id/password', async (req, res) => {
  try {
    const { password } = req.body;
    if (!password || password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters.' });
    }

    const admin = await Admin.findOne({
      _id: req.params.id,
      role: { $ne: 'superadmin' },
    });
    if (!admin) return res.status(404).json({ message: 'Admin not found.' });

    admin.password = password;
    await admin.save();

    res.json({ message: 'Password updated.' });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// DELETE /api/super/admins/:id: only if they have no properties
router.delete('/admins/:id', async (req, res) => {
  try {
    const admin = await Admin.findOne({
      _id: req.params.id,
      role: { $ne: 'superadmin' },
    });
    if (!admin) return res.status(404).json({ message: 'Admin not found.' });

    const count = await Property.countDocuments({ createdBy: admin._id });
    if (count > 0) {
      return res.status(400).json({
        message: `This admin still has ${count} propert${count === 1 ? 'y' : 'ies'}. Move or delete them first.`,
      });
    }

    await Admin.findByIdAndDelete(admin._id);
    res.json({ message: 'Admin deleted.' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════
// PROPERTIES (all admins)
// ══════════════════════════════════════════════════════════════════

// GET /api/super/properties?search=&admin=&status=&page=&limit=
router.get('/properties', async (req, res) => {
  try {
    const { search, admin, status, page = 1, limit = 20 } = req.query;
    const query = {};

    if (search && search.trim()) {
      const re = new RegExp(search.trim(), 'i');
      query.$or = [{ title: re }, { area: re }, { city: re }, { address: re }];
    }
    if (admin === 'unassigned') query.createdBy = null;
    else if (admin) query.createdBy = admin;

    if (status === 'available') query.isAvailable = true;
    if (status === 'unavailable') query.isAvailable = false;

    const skip = (Number(page) - 1) * Number(limit);
    const [properties, total] = await Promise.all([
      Property.find(query)
        .populate('createdBy', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Property.countDocuments(query),
    ]);

    res.json({
      properties,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / Number(limit)),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/super/properties/:id/availability: hide / show (toggle)
// PATCH /api/super/properties/:id/availability: set live / hidden explicitly
router.patch('/properties/:id/availability', async (req, res) => {
  try {
    if (typeof req.body.isAvailable !== 'boolean') {
      return res.status(400).json({ message: 'isAvailable (true or false) is required.' });
    }

    const property = await Property.findByIdAndUpdate(
      req.params.id,
      { $set: { isAvailable: req.body.isAvailable } },
      { new: true }
    );
    if (!property) return res.status(404).json({ message: 'Property not found.' });

    res.json({ _id: property._id, isAvailable: property.isAvailable });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/super/properties/:id/assign: move to another admin
router.patch('/properties/:id/assign', async (req, res) => {
  try {
    const { adminId } = req.body;
    const admin = await Admin.findOne({
      _id: adminId,
      role: { $ne: 'superadmin' },
    });
    if (!admin) return res.status(404).json({ message: 'Admin not found.' });

    const property = await Property.findByIdAndUpdate(
      req.params.id,
      { createdBy: admin._id },
      { new: true }
    ).populate('createdBy', 'name email');
    if (!property) return res.status(404).json({ message: 'Property not found.' });

    res.json(property);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// DELETE /api/super/properties/:id
router.delete('/properties/:id', async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ message: 'Property not found.' });

    await Promise.all(property.images.map((url) => deleteFromCloudinary(url)));
    await Property.findByIdAndDelete(property._id);

    res.json({ message: 'Property deleted.' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════
// LEADS (all admins)
// ══════════════════════════════════════════════════════════════════

// GET /api/super/leads
router.get('/leads', async (req, res) => {
  try {
    const leads = await LeadRequest.find()
      .populate({
        path: 'property',
        select: 'title area city createdBy',
        populate: { path: 'createdBy', select: 'name' },
      })
      .sort({ createdAt: -1 });

    res.json(leads);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/super/leads/:id/status
router.patch('/leads/:id/status', async (req, res) => {
  try {
    const lead = await LeadRequest.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status },
      { new: true, runValidators: true }
    );
    if (!lead) return res.status(404).json({ message: 'Lead not found.' });
    res.json(lead);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════
// REPORTS (all admins)
// ══════════════════════════════════════════════════════════════════

// GET /api/super/reports
router.get('/reports', async (req, res) => {
  try {
    const reports = await Report.find()
      .populate({
        path: 'property',
        select: 'title area city isAvailable createdBy',
        populate: { path: 'createdBy', select: 'name' },
      })
      .sort({ createdAt: -1 });

    res.json(reports);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/super/reports/:id/status
router.patch('/reports/:id/status', async (req, res) => {
  try {
    const report = await Report.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status },
      { new: true, runValidators: true }
    );
    if (!report) return res.status(404).json({ message: 'Report not found.' });
    res.json(report);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

module.exports = router;