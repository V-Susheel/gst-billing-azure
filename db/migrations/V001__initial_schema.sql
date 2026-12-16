/*
  V001 - Initial schema for GST billing + ledger
  Target: Azure SQL Database (T-SQL)

  Conventions
  - Money: DECIMAL(14,2) in INR. Quantities: DECIMAL(12,3).
  - fiscal_year: Indian FY as 'YYYY-YY' (e.g. '2026-27', April to March).
  - doc_type: QUO = quotation, PRO = proforma invoice, INV = tax invoice.
  - The invoice data in these tables is the source of truth; Excel files in Blob
    Storage are copies and PDFs are rendered on demand (see ADR 0002).
*/

IF SCHEMA_ID('billing') IS NULL
    EXEC('CREATE SCHEMA billing');
GO

/* ---------- Reference data ---------- */

CREATE TABLE billing.firms (
    firm_id          INT IDENTITY(1,1) CONSTRAINT pk_firms PRIMARY KEY,
    code             VARCHAR(20)   NOT NULL CONSTRAINT uq_firms_code UNIQUE,  -- used in blob paths, e.g. 'firm-a'
    legal_name       NVARCHAR(200) NOT NULL,
    gstin            CHAR(15)      NOT NULL CONSTRAINT uq_firms_gstin UNIQUE,
    state_code       CHAR(2)       NOT NULL,   -- first two digits of GSTIN, e.g. '36' Telangana
    address          NVARCHAR(500) NOT NULL,
    phone            VARCHAR(20)   NULL,
    email            VARCHAR(200)  NULL,
    bank_name        NVARCHAR(100) NULL,
    bank_account_no  VARCHAR(30)   NULL,
    bank_ifsc        CHAR(11)      NULL,
    excel_template   VARCHAR(200)  NOT NULL CONSTRAINT df_firms_tpl DEFAULT ('default-invoice.xlsx'),
    is_active        BIT           NOT NULL CONSTRAINT df_firms_active DEFAULT (1),
    created_at       DATETIME2(0)  NOT NULL CONSTRAINT df_firms_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT ck_firms_state CHECK (state_code = LEFT(gstin, 2))
);
GO

-- Customers and suppliers share one table; a party can be both.
CREATE TABLE billing.parties (
    party_id         INT IDENTITY(1,1) CONSTRAINT pk_parties PRIMARY KEY,
    name             NVARCHAR(200) NOT NULL,
    gstin            CHAR(15)      NULL,       -- NULL for unregistered parties
    state_code       CHAR(2)       NOT NULL,   -- place of supply for intra/inter-state decision
    billing_address  NVARCHAR(500) NULL,
    shipping_address NVARCHAR(500) NULL,       -- "consignee / shipped to" default
    phone            VARCHAR(20)   NULL,
    email            VARCHAR(200)  NULL,
    is_customer      BIT           NOT NULL CONSTRAINT df_parties_cust DEFAULT (1),
    is_supplier      BIT           NOT NULL CONSTRAINT df_parties_supp DEFAULT (0),
    created_at       DATETIME2(0)  NOT NULL CONSTRAINT df_parties_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT ck_parties_state CHECK (gstin IS NULL OR state_code = LEFT(gstin, 2))
);
CREATE UNIQUE INDEX ux_parties_gstin ON billing.parties (gstin) WHERE gstin IS NOT NULL;
CREATE INDEX ix_parties_name ON billing.parties (name);
GO

CREATE TABLE billing.items (
    item_id          INT IDENTITY(1,1) CONSTRAINT pk_items PRIMARY KEY,
    name             NVARCHAR(200) NOT NULL,
    hsn_sac          VARCHAR(8)    NOT NULL,
    unit             VARCHAR(10)   NOT NULL CONSTRAINT df_items_unit DEFAULT ('NOS'),
    default_rate     DECIMAL(14,2) NULL,
    gst_rate         DECIMAL(5,2)  NOT NULL,   -- total GST %, e.g. 18.00
    is_active        BIT           NOT NULL CONSTRAINT df_items_active DEFAULT (1),
    CONSTRAINT ck_items_gst CHECK (gst_rate IN (0, 0.25, 3, 5, 12, 18, 28, 40))
);
GO

/* ---------- Numbering ---------- */

-- One counter per firm, document type and financial year.
-- next_number can be seeded to continue the existing Excel numbering mid-year.
CREATE TABLE billing.doc_sequences (
    firm_id          INT     NOT NULL CONSTRAINT fk_seq_firm REFERENCES billing.firms (firm_id),
    doc_type         CHAR(3) NOT NULL,
    fiscal_year      CHAR(7) NOT NULL,
    prefix           VARCHAR(10) NOT NULL CONSTRAINT df_seq_prefix DEFAULT (''),
    next_number      INT     NOT NULL CONSTRAINT df_seq_next DEFAULT (1),
    CONSTRAINT pk_doc_sequences PRIMARY KEY (firm_id, doc_type, fiscal_year),
    CONSTRAINT ck_seq_type CHECK (doc_type IN ('QUO', 'PRO', 'INV')),
    CONSTRAINT ck_seq_fy   CHECK (fiscal_year LIKE '[12][0-9][0-9][0-9]-[0-9][0-9]'),
    CONSTRAINT ck_seq_next CHECK (next_number >= 1)
);
GO

/* ---------- Sales documents ---------- */

CREATE TABLE billing.documents (
    document_id          BIGINT IDENTITY(1,1) CONSTRAINT pk_documents PRIMARY KEY,
    firm_id              INT          NOT NULL CONSTRAINT fk_docs_firm  REFERENCES billing.firms (firm_id),
    party_id             INT          NOT NULL CONSTRAINT fk_docs_party REFERENCES billing.parties (party_id),
    doc_type             CHAR(3)      NOT NULL,
    fiscal_year          CHAR(7)      NOT NULL,
    doc_number           INT          NOT NULL,
    doc_no               AS (CONCAT(doc_type, '/', fiscal_year, '/', RIGHT(CONCAT('0000', doc_number), 4))) PERSISTED,
    doc_date             DATE         NOT NULL,
    status               VARCHAR(10)  NOT NULL CONSTRAINT df_docs_status DEFAULT ('DRAFT'),
    source_document_id   BIGINT       NULL CONSTRAINT fk_docs_source REFERENCES billing.documents (document_id), -- quotation -> proforma -> invoice

    -- Header fields from the existing invoice layout
    place_of_supply      CHAR(2)      NOT NULL,   -- state code; differs from firm state => IGST
    ship_to_name         NVARCHAR(200) NULL,
    ship_to_address      NVARCHAR(500) NULL,
    po_number            VARCHAR(50)  NULL,
    po_date              DATE         NULL,
    dc_number            VARCHAR(50)  NULL,
    dc_date              DATE         NULL,
    notes                NVARCHAR(1000) NULL,

    -- Totals (computed by the API, stored for reporting and immutability)
    gross_amount         DECIMAL(14,2) NOT NULL CONSTRAINT df_docs_gross DEFAULT (0),
    discount_amount      DECIMAL(14,2) NOT NULL CONSTRAINT df_docs_disc  DEFAULT (0),
    taxable_amount       DECIMAL(14,2) NOT NULL CONSTRAINT df_docs_tax   DEFAULT (0),
    cgst_amount          DECIMAL(14,2) NOT NULL CONSTRAINT df_docs_cgst  DEFAULT (0),
    sgst_amount          DECIMAL(14,2) NOT NULL CONSTRAINT df_docs_sgst  DEFAULT (0),
    igst_amount          DECIMAL(14,2) NOT NULL CONSTRAINT df_docs_igst  DEFAULT (0),
    round_off            DECIMAL(6,2)  NOT NULL CONSTRAINT df_docs_round DEFAULT (0),
    grand_total          DECIMAL(14,2) NOT NULL CONSTRAINT df_docs_total DEFAULT (0),
    amount_in_words      NVARCHAR(300) NULL,

    excel_blob_path      VARCHAR(300) NULL,       -- set when the .xlsx copy is stored
    created_by           NVARCHAR(200) NOT NULL,
    created_at           DATETIME2(0) NOT NULL CONSTRAINT df_docs_created DEFAULT (SYSUTCDATETIME()),
    issued_at            DATETIME2(0) NULL,
    cancelled_at         DATETIME2(0) NULL,
    cancel_reason        NVARCHAR(300) NULL,

    CONSTRAINT uq_documents_number UNIQUE (firm_id, doc_type, fiscal_year, doc_number),
    CONSTRAINT ck_docs_type   CHECK (doc_type IN ('QUO', 'PRO', 'INV')),
    CONSTRAINT ck_docs_status CHECK (status IN ('DRAFT', 'ISSUED', 'CANCELLED')),
    CONSTRAINT ck_docs_fy     CHECK (fiscal_year LIKE '[12][0-9][0-9][0-9]-[0-9][0-9]'),
    -- Either CGST+SGST (intra-state) or IGST (inter-state), never both
    CONSTRAINT ck_docs_taxsplit CHECK (igst_amount = 0 OR (cgst_amount = 0 AND sgst_amount = 0)),
    CONSTRAINT ck_docs_cancel CHECK (
        (status = 'CANCELLED'  AND cancelled_at IS NOT NULL) OR
        (status <> 'CANCELLED' AND cancelled_at IS NULL))
);
CREATE INDEX ix_documents_party ON billing.documents (party_id, firm_id, fiscal_year) INCLUDE (grand_total, status);
CREATE INDEX ix_documents_date  ON billing.documents (firm_id, doc_date);
GO

CREATE TABLE billing.document_lines (
    document_line_id BIGINT IDENTITY(1,1) CONSTRAINT pk_document_lines PRIMARY KEY,
    document_id      BIGINT        NOT NULL CONSTRAINT fk_lines_doc  REFERENCES billing.documents (document_id) ON DELETE CASCADE,
    line_no          SMALLINT      NOT NULL,
    item_id          INT           NULL CONSTRAINT fk_lines_item REFERENCES billing.items (item_id),
    description      NVARCHAR(500) NOT NULL,
    hsn_sac          VARCHAR(8)    NOT NULL,
    quantity         DECIMAL(12,3) NOT NULL,
    unit             VARCHAR(10)   NOT NULL,
    rate             DECIMAL(14,2) NOT NULL,
    discount_pct     DECIMAL(5,2)  NOT NULL CONSTRAINT df_lines_disc DEFAULT (0),
    taxable_value    DECIMAL(14,2) NOT NULL,
    gst_rate         DECIMAL(5,2)  NOT NULL,
    cgst_amount      DECIMAL(14,2) NOT NULL CONSTRAINT df_lines_cgst DEFAULT (0),
    sgst_amount      DECIMAL(14,2) NOT NULL CONSTRAINT df_lines_sgst DEFAULT (0),
    igst_amount      DECIMAL(14,2) NOT NULL CONSTRAINT df_lines_igst DEFAULT (0),
    line_total       DECIMAL(14,2) NOT NULL,
    CONSTRAINT uq_lines_no UNIQUE (document_id, line_no),
    CONSTRAINT ck_lines_qty  CHECK (quantity > 0),
    CONSTRAINT ck_lines_rate CHECK (rate >= 0),
    CONSTRAINT ck_lines_disc CHECK (discount_pct BETWEEN 0 AND 100)
);
GO

/* ---------- Purchases (supplier bills, from the ledger's Purchase sheet) ---------- */

CREATE TABLE billing.purchase_bills (
    purchase_bill_id BIGINT IDENTITY(1,1) CONSTRAINT pk_purchase_bills PRIMARY KEY,
    firm_id          INT           NOT NULL CONSTRAINT fk_pb_firm  REFERENCES billing.firms (firm_id),
    party_id         INT           NOT NULL CONSTRAINT fk_pb_party REFERENCES billing.parties (party_id),
    fiscal_year      CHAR(7)       NOT NULL,
    supplier_bill_no VARCHAR(50)   NOT NULL,
    bill_date        DATE          NOT NULL,
    taxable_amount   DECIMAL(14,2) NOT NULL,
    gst_amount       DECIMAL(14,2) NOT NULL,
    total_amount     DECIMAL(14,2) NOT NULL,
    notes            NVARCHAR(500) NULL,
    created_at       DATETIME2(0)  NOT NULL CONSTRAINT df_pb_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT uq_pb UNIQUE (firm_id, party_id, supplier_bill_no),
    CONSTRAINT ck_pb_total CHECK (total_amount = taxable_amount + gst_amount)
);
GO

/* ---------- Payments ---------- */

CREATE TABLE billing.payments (
    payment_id       BIGINT IDENTITY(1,1) CONSTRAINT pk_payments PRIMARY KEY,
    firm_id          INT           NOT NULL CONSTRAINT fk_pay_firm  REFERENCES billing.firms (firm_id),
    party_id         INT           NOT NULL CONSTRAINT fk_pay_party REFERENCES billing.parties (party_id),
    direction        VARCHAR(8)    NOT NULL,   -- RECEIVED from customer, PAID to supplier
    fiscal_year      CHAR(7)       NOT NULL,
    payment_date     DATE          NOT NULL,
    amount           DECIMAL(14,2) NOT NULL,
    mode             VARCHAR(10)   NOT NULL,
    reference        VARCHAR(100)  NULL,       -- UTR / cheque no.
    document_id      BIGINT        NULL CONSTRAINT fk_pay_doc REFERENCES billing.documents (document_id),
    purchase_bill_id BIGINT        NULL CONSTRAINT fk_pay_pb  REFERENCES billing.purchase_bills (purchase_bill_id),
    notes            NVARCHAR(500) NULL,
    created_by       NVARCHAR(200) NOT NULL,
    created_at       DATETIME2(0)  NOT NULL CONSTRAINT df_pay_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT ck_pay_dir    CHECK (direction IN ('RECEIVED', 'PAID')),
    CONSTRAINT ck_pay_amount CHECK (amount > 0),
    CONSTRAINT ck_pay_mode   CHECK (mode IN ('CASH', 'UPI', 'NEFT', 'RTGS', 'IMPS', 'CHEQUE', 'OTHER')),
    CONSTRAINT ck_pay_link   CHECK (
        (direction = 'RECEIVED' AND purchase_bill_id IS NULL) OR
        (direction = 'PAID'     AND document_id IS NULL))
);
CREATE INDEX ix_payments_party ON billing.payments (party_id, firm_id, fiscal_year) INCLUDE (amount, direction);
GO

-- Carried forward when a financial year is closed or archived (ADR 0003).
-- Positive = party owes the firm; negative = firm owes the party.
CREATE TABLE billing.opening_balances (
    firm_id          INT           NOT NULL CONSTRAINT fk_ob_firm  REFERENCES billing.firms (firm_id),
    party_id         INT           NOT NULL CONSTRAINT fk_ob_party REFERENCES billing.parties (party_id),
    fiscal_year      CHAR(7)       NOT NULL,
    amount           DECIMAL(14,2) NOT NULL,
    source           VARCHAR(20)   NOT NULL CONSTRAINT df_ob_source DEFAULT ('CARRY_FORWARD'),  -- or MIGRATION from Excel
    created_at       DATETIME2(0)  NOT NULL CONSTRAINT df_ob_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT pk_opening_balances PRIMARY KEY (firm_id, party_id, fiscal_year)
);
GO

/* ---------- Archive tracking (ADR 0003) ---------- */

CREATE TABLE billing.archive_manifest (
    archive_id       INT IDENTITY(1,1) CONSTRAINT pk_archive_manifest PRIMARY KEY,
    firm_id          INT           NOT NULL CONSTRAINT fk_arc_firm REFERENCES billing.firms (firm_id),
    fiscal_year      CHAR(7)       NOT NULL,
    gcs_uri          VARCHAR(400)  NOT NULL,
    crc32c           VARCHAR(16)   NOT NULL,
    size_bytes       BIGINT        NOT NULL,
    document_count   INT           NOT NULL,
    payment_count    INT           NOT NULL,
    retain_until     DATE          NOT NULL,
    uploaded_at      DATETIME2(0)  NOT NULL,
    verified_at      DATETIME2(0)  NULL,     -- set after read-back checksum match
    azure_cleaned_at DATETIME2(0)  NULL,     -- set only after verified_at
    CONSTRAINT uq_archive UNIQUE (firm_id, fiscal_year),
    CONSTRAINT ck_archive_order CHECK (azure_cleaned_at IS NULL OR verified_at IS NOT NULL)
);
GO

/* ---------- Procedures ---------- */

-- Allocates the next number atomically. Safe under concurrent requests.
CREATE OR ALTER PROCEDURE billing.usp_next_doc_number
    @firm_id     INT,
    @doc_type    CHAR(3),
    @fiscal_year CHAR(7),
    @next        INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    UPDATE billing.doc_sequences WITH (UPDLOCK, HOLDLOCK)
       SET @next = next_number,
           next_number = next_number + 1
     WHERE firm_id = @firm_id AND doc_type = @doc_type AND fiscal_year = @fiscal_year;

    IF @@ROWCOUNT = 0
    BEGIN
        INSERT billing.doc_sequences (firm_id, doc_type, fiscal_year, next_number)
        VALUES (@firm_id, @doc_type, @fiscal_year, 2);
        SET @next = 1;
    END

    COMMIT TRANSACTION;
END;
GO

/* ---------- Ledger views (replace the Excel "Sales" / "Purchase" / "View" sheets) ---------- */

-- One row per issued tax invoice with amount received and due, like the old Sales sheet.
CREATE OR ALTER VIEW billing.v_sales_register
AS
SELECT
    d.document_id,
    d.firm_id,
    d.fiscal_year,
    d.doc_no,
    d.doc_date,
    p.party_id,
    p.name                                   AS party_name,
    d.taxable_amount                         AS basic_amount,
    d.cgst_amount + d.sgst_amount + d.igst_amount AS gst_amount,
    d.grand_total                            AS total_amount,
    COALESCE(r.received, 0)                  AS amount_received,
    d.grand_total - COALESCE(r.received, 0)  AS due_amount
FROM billing.documents d
JOIN billing.parties  p ON p.party_id = d.party_id
OUTER APPLY (
    SELECT SUM(pm.amount) AS received
    FROM billing.payments pm
    WHERE pm.document_id = d.document_id AND pm.direction = 'RECEIVED'
) r
WHERE d.doc_type = 'INV' AND d.status = 'ISSUED';
GO

CREATE OR ALTER VIEW billing.v_purchase_register
AS
SELECT
    b.purchase_bill_id,
    b.firm_id,
    b.fiscal_year,
    b.supplier_bill_no,
    b.bill_date,
    p.party_id,
    p.name                                     AS party_name,
    b.taxable_amount                           AS basic_amount,
    b.gst_amount,
    b.total_amount,
    COALESCE(x.paid, 0)                        AS amount_paid,
    b.total_amount - COALESCE(x.paid, 0)       AS due_amount
FROM billing.purchase_bills b
JOIN billing.parties p ON p.party_id = b.party_id
OUTER APPLY (
    SELECT SUM(pm.amount) AS paid
    FROM billing.payments pm
    WHERE pm.purchase_bill_id = b.purchase_bill_id AND pm.direction = 'PAID'
) x;
GO

-- Balance per firm / party / financial year, including opening balance and
-- payments not linked to a specific invoice (on-account payments).
-- Positive balance = party owes the firm.
CREATE OR ALTER VIEW billing.v_party_balance
AS
WITH movements AS (
    SELECT firm_id, party_id, fiscal_year, amount AS opening, 0 AS invoiced, 0 AS received, 0 AS billed_to_us, 0 AS paid
      FROM billing.opening_balances
    UNION ALL
    SELECT firm_id, party_id, fiscal_year, 0, grand_total, 0, 0, 0
      FROM billing.documents WHERE doc_type = 'INV' AND status = 'ISSUED'
    UNION ALL
    SELECT firm_id, party_id, fiscal_year, 0, 0, amount, 0, 0
      FROM billing.payments WHERE direction = 'RECEIVED'
    UNION ALL
    SELECT firm_id, party_id, fiscal_year, 0, 0, 0, total_amount, 0
      FROM billing.purchase_bills
    UNION ALL
    SELECT firm_id, party_id, fiscal_year, 0, 0, 0, 0, amount
      FROM billing.payments WHERE direction = 'PAID'
)
SELECT
    m.firm_id,
    m.party_id,
    p.name AS party_name,
    m.fiscal_year,
    SUM(m.opening)      AS opening_balance,
    SUM(m.invoiced)     AS total_invoiced,
    SUM(m.received)     AS total_received,
    SUM(m.billed_to_us) AS total_purchased,
    SUM(m.paid)         AS total_paid,
    SUM(m.opening) + SUM(m.invoiced) - SUM(m.received) - SUM(m.billed_to_us) + SUM(m.paid) AS closing_balance
FROM movements m
JOIN billing.parties p ON p.party_id = m.party_id
GROUP BY m.firm_id, m.party_id, p.name, m.fiscal_year;
GO
