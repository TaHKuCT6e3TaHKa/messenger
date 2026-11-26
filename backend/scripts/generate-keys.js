// Генератор секретов для .env: node scripts/generate-keys.js
const crypto = require('crypto');

console.log(`JWT_SECRET=${crypto.randomBytes(32).toString('hex')}`);
console.log(`MASTER_KEY=${crypto.randomBytes(32).toString('hex')}`);
