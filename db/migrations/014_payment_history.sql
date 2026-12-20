-- Payment history (client) and earnings / statements (partner).
-- Refunds remember why they were sent (cancellation, goodwill, dispute, double payment) for the client's history.
ALTER TABLE payments ADD COLUMN reason VARCHAR(300);

-- Partner statements: completed bookings by month.
CREATE INDEX idx_bookings_partner_completed ON bookings(partner_id, completed_at) WHERE status = 'completed';
