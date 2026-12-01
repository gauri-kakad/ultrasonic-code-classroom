// Runs the real backend with the in-memory stand-in (no MongoDB needed).
// For UI tryouts only: all data disappears when the process stops.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'local-test-secret';
require('./memory-db').install();
require('../src/index.js');
