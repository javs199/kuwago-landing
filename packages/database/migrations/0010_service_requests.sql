-- Solicitudes de servicios del marketplace (spec 024). Sin pago: registro de respaldo del correo a Kuwago.
CREATE TABLE service_requests (
  id TEXT PRIMARY KEY NOT NULL,
  public_code TEXT UNIQUE NOT NULL CHECK(length(public_code) = 17 AND public_code GLOB 'KW-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-*'),
  created_at TEXT NOT NULL,
  locale TEXT NOT NULL CHECK(locale IN ('es','en')),
  guest_name TEXT NOT NULL CHECK(length(guest_name) BETWEEN 2 AND 80),
  guest_email TEXT NOT NULL CHECK(length(guest_email) BETWEEN 3 AND 254),
  guest_phone TEXT NOT NULL CHECK(length(guest_phone) BETWEEN 7 AND 24),
  staying_with_us INTEGER NOT NULL CHECK(staying_with_us IN (0,1)),
  property_slug TEXT CHECK(property_slug IS NULL OR length(property_slug) <= 60),
  stay_from TEXT, stay_to TEXT, service_from TEXT, service_to TEXT,
  service_address TEXT CHECK(service_address IS NULL OR length(service_address) <= 300),
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 1000),
  lines_json TEXT NOT NULL CHECK(json_valid(lines_json) AND json_type(lines_json) = 'array'),
  totals_json TEXT NOT NULL CHECK(json_valid(totals_json) AND json_type(totals_json) = 'object'),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json) = 'object'),
  privacy_version TEXT NOT NULL CHECK(length(privacy_version) BETWEEN 1 AND 20),
  consent_at TEXT NOT NULL,
  email_status TEXT NOT NULL DEFAULT 'pending' CHECK(email_status IN ('pending','sent','failed','skipped')),
  guest_email_status TEXT NOT NULL DEFAULT 'pending' CHECK(guest_email_status IN ('pending','sent','failed','skipped')),
  email_attempts INTEGER NOT NULL DEFAULT 0 CHECK(email_attempts >= 0),
  guest_email_attempts INTEGER NOT NULL DEFAULT 0 CHECK(guest_email_attempts >= 0),
  email_error TEXT CHECK(email_error IS NULL OR length(email_error) <= 300),
  ip_hash TEXT NOT NULL CHECK(length(ip_hash) = 64),
  guest_email_hash TEXT NOT NULL CHECK(length(guest_email_hash) = 64),
  CHECK((staying_with_us = 1 AND property_slug IS NOT NULL AND stay_from IS NOT NULL AND stay_to IS NOT NULL AND service_from IS NULL AND service_to IS NULL)
     OR (staying_with_us = 0 AND property_slug IS NULL AND stay_from IS NULL AND stay_to IS NULL AND service_from IS NOT NULL AND service_to IS NOT NULL))
) STRICT;
CREATE INDEX service_requests_created ON service_requests(created_at);
CREATE INDEX service_requests_ip ON service_requests(ip_hash,created_at);
CREATE INDEX service_requests_guest ON service_requests(guest_email_hash,created_at);
