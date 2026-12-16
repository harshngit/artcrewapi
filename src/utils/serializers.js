// Shapes returned to the apps. Admin endpoints return the full model row instead.
const USER_FIELDS = [
  'id',
  'name',
  'email',
  'phone',
  'role',
  'status',
  'profile_image',
  'language',
  'area',
  'city_id',
  'city_name',
  'is_email_verified',
  'is_phone_verified',
  'created_at',
];

const publicUser = (user) => {
  if (!user) return null;
  return USER_FIELDS.reduce((acc, k) => {
    acc[k] = user[k] === undefined ? null : user[k];
    return acc;
  }, {});
};

const publicPartner = (partner) => (partner ? { id: partner.id, type: partner.type, status: partner.status } : null);

module.exports = { publicUser, publicPartner, USER_FIELDS };
