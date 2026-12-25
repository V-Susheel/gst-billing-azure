/*
  V006: the ledger. Payments can settle several invoices (or purchase bills), carry TDS,
  and leave an advance; wrong entries are voided, never deleted.

  - payments: tds_amount (deducted by the customer and counted as settled), void fields.
  - payment_allocations: which invoices / purchase bills a payment settles, and how much.
    What isn't allocated is an advance (on account) and can be allocated later.
  - purchase_bills: who entered them, void fields.
  - Views recalculated from allocations:
      v_sales_register     invoice, received, TDS, due, Paid / Partly paid / Pending
      v_purchase_register  bill, paid, due, status
      v_party_balance      per firm, party and year; positive = the party owes the firm

  Run with sqlcmd -b so the first error stops the script.
*/

SET XACT_ABORT ON;
GO

BEGIN TRANSACTION;

ALTER TABLE billing.payments ADD
    tds_amount  DECIMAL(14,2) NOT NULL CONSTRAINT df_pay_tds DEFAULT (0),
    is_void     BIT           NOT NULL CONSTRAINT df_pay_void DEFAULT (0),
    void_reason NVARCHAR(300) NULL,
    voided_by   NVARCHAR(200) NULL,
    voided_at   DATETIME2(0)  NULL;
GO

ALTER TABLE billing.payments ADD
    CONSTRAINT ck_pay_tds CHECK (tds_amount >= 0),
    CONSTRAINT ck_pay_void CHECK (is_void = 0 OR (void_reason IS NOT NULL AND voided_at IS NOT NULL));

ALTER TABLE billing.purchase_bills ADD
    created_by  NVARCHAR(200) NULL,
    is_void     BIT           NOT NULL CONSTRAINT df_pb_void DEFAULT (0),
    void_reason NVARCHAR(300) NULL,
    voided_at   DATETIME2(0)  NULL;

CREATE TABLE billing.payment_allocations (
    allocation_id    BIGINT IDENTITY(1,1) CONSTRAINT pk_payment_allocations PRIMARY KEY,
    payment_id       BIGINT        NOT NULL CONSTRAINT fk_alloc_payment REFERENCES billing.payments (payment_id),
    document_id      BIGINT        NULL     CONSTRAINT fk_alloc_doc     REFERENCES billing.documents (document_id),
    purchase_bill_id BIGINT        NULL     CONSTRAINT fk_alloc_pb      REFERENCES billing.purchase_bills (purchase_bill_id),
    amount           DECIMAL(14,2) NOT NULL,
    created_by       NVARCHAR(200) NOT NULL,
    created_at       DATETIME2(0)  NOT NULL CONSTRAINT df_alloc_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT ck_alloc_amount CHECK (amount > 0),
    CONSTRAINT ck_alloc_target CHECK (
        (document_id IS NOT NULL AND purchase_bill_id IS NULL) OR
        (document_id IS NULL AND purchase_bill_id IS NOT NULL))
);
CREATE INDEX ix_alloc_payment ON billing.payment_allocations (payment_id);
CREATE INDEX ix_alloc_doc ON billing.payment_allocations (document_id) WHERE document_id IS NOT NULL;
CREATE INDEX ix_alloc_pb ON billing.payment_allocations (purchase_bill_id) WHERE purchase_bill_id IS NOT NULL;
CREATE INDEX ix_payments_party_date ON billing.payments (firm_id, party_id, payment_date);   -- statements; V001 has ix_payments_party for totals

COMMIT;
GO

-- Payments recorded against one invoice or bill before V006 become allocations.
INSERT billing.payment_allocations (payment_id, document_id, purchase_bill_id, amount, created_by)
SELECT p.payment_id, p.document_id, p.purchase_bill_id, p.amount, p.created_by
  FROM billing.payments p
 WHERE (p.document_id IS NOT NULL OR p.purchase_bill_id IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM billing.payment_allocations a WHERE a.payment_id = p.payment_id);
GO

CREATE OR ALTER VIEW billing.v_sales_register
AS
SELECT
    d.document_id,
    d.firm_id,
    d.fiscal_year,
    d.doc_no,
    d.doc_number,
    d.doc_date,
    p.party_id,
    p.name                                         AS party_name,
    d.taxable_amount                               AS basic_amount,
    d.cgst_amount + d.sgst_amount + d.igst_amount  AS gst_amount,
    d.grand_total                                  AS total_amount,
    COALESCE(s.settled, 0)                         AS amount_settled,
    d.grand_total - COALESCE(s.settled, 0)         AS due_amount,
    CASE WHEN COALESCE(s.settled, 0) >= d.grand_total THEN 'PAID'
         WHEN COALESCE(s.settled, 0) > 0             THEN 'PART_PAID'
         ELSE 'PENDING' END                        AS payment_status
FROM billing.documents d
JOIN billing.parties  p ON p.party_id = d.party_id
OUTER APPLY (
    SELECT SUM(a.amount) AS settled
      FROM billing.payment_allocations a
      JOIN billing.payments pm ON pm.payment_id = a.payment_id AND pm.is_void = 0
     WHERE a.document_id = d.document_id
) s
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
    b.total_amount - COALESCE(x.paid, 0)       AS due_amount,
    CASE WHEN COALESCE(x.paid, 0) >= b.total_amount THEN 'PAID'
         WHEN COALESCE(x.paid, 0) > 0               THEN 'PART_PAID'
         ELSE 'PENDING' END                    AS payment_status,
    b.notes
FROM billing.purchase_bills b
JOIN billing.parties p ON p.party_id = b.party_id
OUTER APPLY (
    SELECT SUM(a.amount) AS paid
      FROM billing.payment_allocations a
      JOIN billing.payments pm ON pm.payment_id = a.payment_id AND pm.is_void = 0
     WHERE a.purchase_bill_id = b.purchase_bill_id
) x
WHERE b.is_void = 0;
GO

-- Balance per firm / party / financial year. Positive = the party owes the firm.
-- TDS deducted by a customer counts as received (the customer pays it to the government
-- on the firm's behalf and it shows in the firm's Form 26AS).
CREATE OR ALTER VIEW billing.v_party_balance
AS
WITH movements AS (
    SELECT firm_id, party_id, fiscal_year, amount AS opening, 0 AS invoiced, 0 AS received, 0 AS tds, 0 AS billed_to_us, 0 AS paid
      FROM billing.opening_balances
    UNION ALL
    SELECT firm_id, party_id, fiscal_year, 0, grand_total, 0, 0, 0, 0
      FROM billing.documents WHERE doc_type = 'INV' AND status = 'ISSUED'
    UNION ALL
    SELECT firm_id, party_id, fiscal_year, 0, 0, amount, tds_amount, 0, 0
      FROM billing.payments WHERE direction = 'RECEIVED' AND is_void = 0
    UNION ALL
    SELECT firm_id, party_id, fiscal_year, 0, 0, 0, 0, total_amount, 0
      FROM billing.purchase_bills WHERE is_void = 0
    UNION ALL
    SELECT firm_id, party_id, fiscal_year, 0, 0, 0, 0, 0, amount + tds_amount
      FROM billing.payments WHERE direction = 'PAID' AND is_void = 0
)
SELECT
    m.firm_id,
    m.party_id,
    p.name AS party_name,
    m.fiscal_year,
    SUM(m.opening)      AS opening_balance,
    SUM(m.invoiced)     AS total_invoiced,
    SUM(m.received)     AS total_received,
    SUM(m.tds)          AS total_tds,
    SUM(m.billed_to_us) AS total_purchased,
    SUM(m.paid)         AS total_paid,
    SUM(m.opening) + SUM(m.invoiced) - SUM(m.received) - SUM(m.tds) - SUM(m.billed_to_us) + SUM(m.paid) AS closing_balance
FROM movements m
JOIN billing.parties p ON p.party_id = m.party_id
GROUP BY m.firm_id, m.party_id, p.name, m.fiscal_year;
GO
