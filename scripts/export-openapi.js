// npm run docs:export → writes docs/api/openapi.json (committed; the Flutter team imports it into Postman).
const fs = require('fs');
const path = require('path');

// Exported spec always lists the placeholder servers, not whatever the local .env says.
process.env.SWAGGER_SERVERS = process.env.SWAGGER_EXPORT_SERVERS || 'http://localhost:5000/api/v1,https://api.artcrew.in/api/v1';

const spec = require('../src/config/swagger');
const out = path.join(__dirname, '..', 'docs', 'api', 'openapi.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`✅ Wrote ${path.relative(process.cwd(), out)} (${Object.keys(spec.paths).length} paths)`);
