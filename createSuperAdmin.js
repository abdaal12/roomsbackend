require('dotenv').config();
const mongoose = require('mongoose');
const Admin = require('./models/Admin');

// Usage: node createSuperAdmin.js email@example.com "Your Name" "StrongPassword"
// If the email already exists, that account is promoted (name/password ignored).
const [, , email, name, password] = process.argv;

if (!email) {
  console.log('Usage: node createSuperAdmin.js email "Name" "Password"');
  process.exit(1);
}

mongoose
  .connect(process.env.MONGODB_URI)
  .then(async () => {
    let admin = await Admin.findOne({ email: email.toLowerCase().trim() });

    if (admin) {
      admin.role = 'superadmin';
      admin.isActive = true;
      await admin.save();
      console.log('Existing account promoted to superadmin:', admin.email);
    } else {
      if (!name || !password) {
        console.log('New account needs a name and password.');
        process.exit(1);
      }
      admin = await Admin.create({ name, email, password, role: 'superadmin' });
      console.log('Superadmin created:', admin.email);
    }
    process.exit(0);
  })
  .catch((err) => {
    console.error(err.message);
    process.exit(1);
  });