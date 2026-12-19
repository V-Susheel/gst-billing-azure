/*
  V005: each document keeps the letterhead it was issued with, and who cancelled it.

  - documents.firm_*: the firm's name, address, mobile and GSTIN copied when the document is
    issued (like the bank account in V004), so a later change of name, address or GSTIN
    doesn't alter invoices already issued. Existing documents get the current details.
  - documents.cancelled_by: who cancelled it (cancelled_at and cancel_reason exist since V001).
  - An index to find documents converted from a quotation or proforma.

  Run with sqlcmd -b so the first error stops the script.
*/

SET XACT_ABORT ON;
GO

BEGIN TRANSACTION;

ALTER TABLE billing.documents ADD
    firm_legal_name NVARCHAR(200) NULL,
    firm_address    NVARCHAR(500) NULL,
    firm_phone      VARCHAR(20)   NULL,
    firm_gstin      CHAR(15)      NULL,
    cancelled_by    NVARCHAR(200) NULL;

COMMIT;
GO

UPDATE d
   SET firm_legal_name = f.legal_name, firm_address = f.address, firm_phone = f.phone, firm_gstin = f.gstin
  FROM billing.documents d
  JOIN billing.firms f ON f.firm_id = d.firm_id
 WHERE d.firm_legal_name IS NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_documents_source' AND object_id = OBJECT_ID('billing.documents'))
    CREATE INDEX ix_documents_source ON billing.documents (source_document_id) WHERE source_document_id IS NOT NULL;
GO
