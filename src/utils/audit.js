const pool = require('../config/db');

// Records a sensitive action (status / role / money changes). Pass a transaction client as
// `db` to make the audit row part of the same transaction as the change itself.
const audit = ({ actorId = null, action, entity = null, entityId = null, meta = null, ip = null }, db = pool) =>
  db.query(
    `INSERT INTO audit_logs (actor_id, action, entity, entity_id, meta, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [actorId, action, entity, entityId, meta ? JSON.stringify(meta) : null, ip || null]
  );

module.exports = audit;
