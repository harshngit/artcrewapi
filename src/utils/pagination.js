// ?page=&limit= convention (PRD §2). limit is capped so a client can't pull the whole table.
const getPagination = (query, { defaultLimit = 20, maxLimit = 100 } = {}) => {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || defaultLimit, 1), maxLimit);
  return { page, limit, offset: (page - 1) * limit };
};

const paginationMeta = ({ page, limit }, total) => ({
  page,
  limit,
  total,
  total_pages: Math.ceil(total / limit),
});

module.exports = { getPagination, paginationMeta };
