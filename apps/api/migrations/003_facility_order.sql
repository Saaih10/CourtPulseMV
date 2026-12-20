-- Facilities are listed in the order they were added (the catalogue order), not alphabetically,
-- so the first facility an admin sees is stable and new facilities appear at the end.
ALTER TABLE facilities ADD COLUMN seq bigserial;
