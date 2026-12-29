BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE document_attachments
  DROP CONSTRAINT IF EXISTS document_attachments_size,
  ADD CONSTRAINT document_attachments_size CHECK (byte_size > 0 AND byte_size <= 104857600);
ALTER TABLE document_uploads
  DROP CONSTRAINT IF EXISTS document_uploads_byte_size_check,
  ADD CONSTRAINT document_uploads_byte_size_check CHECK (byte_size > 0 AND byte_size <= 104857600);
ALTER TABLE document_upload_chunks
  DROP CONSTRAINT IF EXISTS document_upload_chunks_chunk_index_check,
  ADD CONSTRAINT document_upload_chunks_chunk_index_check CHECK (chunk_index >= 0 AND chunk_index < 100);
COMMIT;
