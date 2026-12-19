/*
  V004: several bank accounts per firm, chosen per invoice.

  - billing.firm_bank_accounts: a firm's accounts, one of them the default.
  - billing.documents gets the chosen account, plus a copy of its details at the time of
    issue, so an invoice always prints the account it was issued with, even after an
    account is edited or closed.
  - The single bank account each firm had (firms.bank_*) becomes its default account.
    Those columns stay for now but are no longer read by the API.

  Run with sqlcmd -b so the first error stops the script.
*/

SET XACT_ABORT ON;
GO

BEGIN TRANSACTION;

CREATE TABLE billing.firm_bank_accounts (
    bank_account_id  INT IDENTITY(1,1) CONSTRAINT pk_firm_bank_accounts PRIMARY KEY,
    firm_id          INT           NOT NULL CONSTRAINT fk_fba_firm REFERENCES billing.firms (firm_id),
    label            NVARCHAR(60)  NOT NULL,   -- what the dropdown shows, e.g. N'SBI Secunderabad'
    bank_name        NVARCHAR(100) NOT NULL,   -- printed as "Bank: ..."
    account_no       VARCHAR(30)   NOT NULL,
    ifsc             CHAR(11)      NOT NULL,
    is_default       BIT           NOT NULL CONSTRAINT df_fba_default DEFAULT (0),
    is_active        BIT           NOT NULL CONSTRAINT df_fba_active DEFAULT (1),
    sort_order       SMALLINT      NOT NULL CONSTRAINT df_fba_sort DEFAULT (0),
    created_at       DATETIME2(0)  NOT NULL CONSTRAINT df_fba_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT uq_fba_account UNIQUE (firm_id, account_no),
    CONSTRAINT ck_fba_ifsc CHECK (ifsc LIKE '[A-Z][A-Z][A-Z][A-Z]0[A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9]'),
    CONSTRAINT ck_fba_default_active CHECK (is_default = 0 OR is_active = 1)
);

-- At most one default account per firm.
CREATE UNIQUE INDEX ux_fba_one_default ON billing.firm_bank_accounts (firm_id) WHERE is_default = 1;

ALTER TABLE billing.documents ADD
    bank_account_id INT           NULL CONSTRAINT fk_docs_bank REFERENCES billing.firm_bank_accounts (bank_account_id),
    bank_name       NVARCHAR(100) NULL,   -- copied from the account when the invoice is issued
    bank_account_no VARCHAR(30)   NULL,
    bank_ifsc       CHAR(11)      NULL;

COMMIT;
GO

-- Each firm's existing account becomes its default (skipped for firms without one, or if already done).
INSERT billing.firm_bank_accounts (firm_id, label, bank_name, account_no, ifsc, is_default)
SELECT f.firm_id, LEFT(f.bank_name, 60), f.bank_name, f.bank_account_no, UPPER(f.bank_ifsc), 1
  FROM billing.firms f
 WHERE f.bank_name IS NOT NULL AND f.bank_account_no IS NOT NULL AND f.bank_ifsc IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM billing.firm_bank_accounts a WHERE a.firm_id = f.firm_id);

-- Invoices issued before this change printed the firm's account: record it on them.
UPDATE d
   SET bank_account_id = a.bank_account_id, bank_name = a.bank_name,
       bank_account_no = a.account_no, bank_ifsc = a.ifsc
  FROM billing.documents d
  JOIN billing.firm_bank_accounts a ON a.firm_id = d.firm_id AND a.is_default = 1
 WHERE d.bank_account_id IS NULL;
GO
