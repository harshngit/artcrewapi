// setupFilesAfterEach-env: close this test file's DB pool so Jest can exit cleanly.
const pool = require('../../src/config/db');

afterAll(() => pool.end());
