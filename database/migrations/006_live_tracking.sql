-- Migration 006: Live active job tracking table for accepted/active bookings
CREATE TABLE IF NOT EXISTS booking_tracking (
  booking_id INT UNSIGNED PRIMARY KEY,
  worker_id INT UNSIGNED NOT NULL,
  customer_id INT UNSIGNED NOT NULL,
  worker_lat DECIMAL(10, 7) NOT NULL,
  worker_lng DECIMAL(10, 7) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_tracking_booking
    FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_tracking_worker
    FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
  CONSTRAINT fk_tracking_customer
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  INDEX idx_tracking_worker (worker_id, is_active),
  INDEX idx_tracking_customer (customer_id, is_active)
) ENGINE=InnoDB;
