const pool = require('../config/db');

const DEFAULTS = {
  categories: [],
  styles: [],
  budget_min: null,
  budget_max: null,
  notification_settings: { push: true, sms: true, email: true, whatsapp: false },
};

const COLUMNS = 'categories, styles, budget_min, budget_max, notification_settings, updated_at';

// Users without a row yet get the defaults rather than a 404.
const get = async (userId) => {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM user_preferences WHERE user_id = $1`, [userId]);
  return rows[0] || { ...DEFAULTS, updated_at: null };
};

// Upsert. notification_settings is merged key-by-key so a client can flip one channel
// without resending the others; the other fields are replaced when present.
const upsert = async (userId, data) => {
  const { rows } = await pool.query(
    `INSERT INTO user_preferences (user_id, categories, styles, budget_min, budget_max, notification_settings)
     VALUES ($1, COALESCE($2::jsonb, '[]'::jsonb), COALESCE($3::jsonb, '[]'::jsonb), $4, $5,
             $7::jsonb || COALESCE($6::jsonb, '{}'::jsonb))
     ON CONFLICT (user_id) DO UPDATE SET
       categories            = COALESCE($2::jsonb, user_preferences.categories),
       styles                = COALESCE($3::jsonb, user_preferences.styles),
       budget_min            = CASE WHEN $8 THEN $4 ELSE user_preferences.budget_min END,
       budget_max            = CASE WHEN $9 THEN $5 ELSE user_preferences.budget_max END,
       notification_settings = user_preferences.notification_settings || COALESCE($6::jsonb, '{}'::jsonb)
     RETURNING ${COLUMNS}`,
    [
      userId,
      data.categories !== undefined ? JSON.stringify(data.categories) : null,
      data.styles !== undefined ? JSON.stringify(data.styles) : null,
      data.budget_min ?? null,
      data.budget_max ?? null,
      data.notification_settings !== undefined ? JSON.stringify(data.notification_settings) : null,
      JSON.stringify(DEFAULTS.notification_settings),
      data.budget_min !== undefined,
      data.budget_max !== undefined,
    ]
  );
  return rows[0];
};

module.exports = { get, upsert };
