/*
  V002 - Match the real invoice layout (the business's Excel template)

  - HSN/SAC is typed by the user and may be blank
  - Item descriptions can be long
  - Billed-to / shipped-to are free text on each document, as on the printed invoice
  - Per invoice: show or hide the Disc% column, and GST (CGST+SGST) or IGST
  - Edits after issue keep the previous version (document_revisions)
*/

ALTER TABLE billing.items          ALTER COLUMN hsn_sac VARCHAR(8) NULL;
ALTER TABLE billing.document_lines ALTER COLUMN hsn_sac VARCHAR(8) NULL;
ALTER TABLE billing.document_lines ALTER COLUMN description NVARCHAR(2000) NOT NULL;
ALTER TABLE billing.items          ALTER COLUMN name NVARCHAR(2000) NOT NULL;

-- Tax mode is chosen on the invoice, so place of supply becomes optional.
ALTER TABLE billing.documents ALTER COLUMN place_of_supply CHAR(2) NULL;
GO

ALTER TABLE billing.documents ADD
    bill_to_text   NVARCHAR(1000) NULL,
    ship_to_text   NVARCHAR(1000) NULL,
    show_discount  BIT        NOT NULL CONSTRAINT df_docs_showdisc DEFAULT (1),
    tax_mode       VARCHAR(4) NOT NULL CONSTRAINT df_docs_taxmode  DEFAULT ('GST'),
    revision       INT        NOT NULL CONSTRAINT df_docs_revision DEFAULT (1),
    updated_by     NVARCHAR(200) NULL,
    updated_at     DATETIME2(0)  NULL;
GO

ALTER TABLE billing.documents ADD
    CONSTRAINT ck_docs_taxmode CHECK (tax_mode IN ('GST', 'IGST')),
    -- Stored tax amounts must agree with the chosen mode
    CONSTRAINT ck_docs_taxmode_amounts CHECK (
        (tax_mode = 'GST'  AND igst_amount = 0) OR
        (tax_mode = 'IGST' AND cgst_amount = 0 AND sgst_amount = 0));
GO

-- Full snapshot of a document before each change, so nothing is ever lost.
CREATE TABLE billing.document_revisions (
    revision_id   BIGINT IDENTITY(1,1) CONSTRAINT pk_document_revisions PRIMARY KEY,
    document_id   BIGINT         NOT NULL CONSTRAINT fk_rev_doc REFERENCES billing.documents (document_id),
    revision      INT            NOT NULL,
    snapshot_json NVARCHAR(MAX)  NOT NULL,
    changed_by    NVARCHAR(200)  NOT NULL,
    changed_at    DATETIME2(0)   NOT NULL CONSTRAINT df_rev_changed DEFAULT (SYSUTCDATETIME()),
    reason        NVARCHAR(300)  NULL,
    CONSTRAINT uq_rev UNIQUE (document_id, revision),
    CONSTRAINT ck_rev_json CHECK (ISJSON(snapshot_json) = 1)
);
GO

-- Search on the Invoices page: by date, customer and number.
CREATE INDEX ix_documents_search ON billing.documents (firm_id, fiscal_year, doc_type, doc_date DESC)
    INCLUDE (doc_number, party_id, grand_total, status);
GO
