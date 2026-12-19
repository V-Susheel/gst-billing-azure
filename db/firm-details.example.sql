/*
  Real firm details: the letterhead and GSTIN printed on every invoice, each firm's bank
  accounts, and the names in the web page's Firm dropdown. DO NOT COMMIT the filled-in copy.
  Needs migration V004 (bank accounts).

  1. Copy this file to db/local/firm-details.sql   (db/local/ is git-ignored)
  2. Fill in the firms, their bank accounts, and the numbering section at the end
  3. Run it (safe to run again after any change; it updates in place):
       sqlcmd -S <server> -d <db> --authentication-method ActiveDirectoryDefault -b -i db\local\firm-details.sql

  How each field prints (Excel and PDF):
    legal_name       big title at the top, in capitals             DEMO INSTRUMENTS
    address          line 1 on its own line; any further lines are joined with ", " on the next line
                     separate lines with CHAR(10):  N'Plot 1, Sample Estate' + CHAR(10) + N'Hyderabad, Telangana 500001'
    phone            "MOBILE NO. <phone>"  (up to 20 characters, e.g. '9000000001' or '9000000001/02')
    gstin            "GSTIN NO. <gstin>"; its first two digits must equal state_code (36 = Telangana)

  Bank accounts (any number per firm, exactly one default):
    label            what the bank dropdown on the invoice page shows, e.g. N'SBI Secunderabad'
    bank_name        "Bank: <bank_name>"   (include the branch, e.g. N'State Bank of India, Secunderabad')
    account_no       "A/C No.: <number>"
    ifsc             "IFSC: <code>"
    is_default       1 for the account new invoices start with; 0 for the others
  An account removed from this list is hidden from the dropdown; invoices already issued with it
  keep printing it.

  code: a short id (up to 20 characters), lowercase letters, digits and dashes (used in file paths, e.g. firm-a/2026-27/INV-0101.xlsx).
        Don't change a firm's code once invoices exist.

  Name, address, mobile and GSTIN changes apply to new invoices and to every PDF downloaded from
  then on. Each invoice keeps the bank account it was issued with. Excel copies already saved keep
  everything as it was saved.
*/

SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @firms TABLE (
    code            VARCHAR(20)   NOT NULL PRIMARY KEY,   -- same sizes as billing.firms, so a value that's too long stops here
    legal_name      NVARCHAR(200) NOT NULL,
    gstin           CHAR(15)      NOT NULL,
    state_code      CHAR(2)       NOT NULL,
    address         NVARCHAR(500) NOT NULL,
    phone           VARCHAR(20)   NULL,
    email           VARCHAR(200)  NULL
);

INSERT @firms (code, legal_name, gstin, state_code, address, phone, email)
VALUES
    ('firm-a', N'FIRM A LEGAL NAME', '36XXXXX0000X1Z0', '36', N'Address line 1' + CHAR(10) + N'City - PIN', '9xxxxxxxxx', NULL),
    ('firm-b', N'FIRM B LEGAL NAME', '36XXXXX0000X1Z0', '36', N'Address line 1' + CHAR(10) + N'City - PIN', '9xxxxxxxxx', NULL),
    ('firm-c', N'FIRM C LEGAL NAME', '36XXXXX0000X1Z0', '36', N'Address line 1' + CHAR(10) + N'City - PIN', '9xxxxxxxxx', NULL);

DECLARE @banks TABLE (
    code       VARCHAR(20)   NOT NULL,
    label      NVARCHAR(60)  NOT NULL,
    bank_name  NVARCHAR(100) NOT NULL,
    account_no VARCHAR(30)   NOT NULL,
    ifsc       CHAR(11)      NOT NULL,
    is_default BIT           NOT NULL,
    sort_order SMALLINT      NOT NULL,
    PRIMARY KEY (code, account_no)
);

INSERT @banks (code, label, bank_name, account_no, ifsc, is_default, sort_order)
VALUES
    ('firm-a', N'Bank A, branch', N'Bank name, branch', '000000000001', 'XXXX0000000', 1, 1),
    ('firm-b', N'Bank A, branch', N'Bank name, branch', '000000000002', 'XXXX0000000', 1, 1),
    -- a firm with several accounts: one row each, one of them the default
    ('firm-c', N'Bank A, branch', N'Bank name, branch', '000000000003', 'XXXX0000000', 1, 1),
    ('firm-c', N'Bank B, branch', N'Bank name, branch', '000000000004', 'XXXX0000000', 0, 2),
    ('firm-c', N'Bank C, branch', N'Bank name, branch', '000000000005', 'XXXX0000000', 0, 3);

UPDATE @firms SET gstin = UPPER(gstin);
UPDATE @banks SET ifsc = UPPER(ifsc);

-- ---------- Checks: stop before changing anything if a row looks wrong; the message names the row ----------
DECLARE @bad NVARCHAR(1000);
SET @bad = (SELECT STRING_AGG(code, ', ') FROM @firms WHERE code NOT LIKE '[a-z0-9]%' OR code LIKE '%[^a-z0-9-]%' COLLATE Latin1_General_BIN);
IF @bad IS NOT NULL BEGIN SET @bad = CONCAT(N'code: use lowercase letters, digits and dashes only: ', @bad); THROW 50010, @bad, 1; END

SET @bad = (SELECT STRING_AGG(CONCAT(code, ' (', gstin, ')'), ', ') FROM @firms
             WHERE gstin NOT LIKE '[0-9][0-9][A-Z][A-Z][A-Z][A-Z][A-Z][0-9][0-9][0-9][0-9][A-Z][1-9A-Z]Z[0-9A-Z]');
IF @bad IS NOT NULL BEGIN SET @bad = CONCAT(N'gstin: a GSTIN looks like 36ABCDE1234F1Z5: ', @bad); THROW 50011, @bad, 1; END

SET @bad = (SELECT STRING_AGG(CONCAT(code, ' (GSTIN starts ', LEFT(gstin, 2), ', state_code ', state_code, ')'), ', ')
              FROM @firms WHERE LEFT(gstin, 2) <> state_code);
IF @bad IS NOT NULL BEGIN SET @bad = CONCAT(N'state_code must equal the first two digits of the GSTIN: ', @bad); THROW 50012, @bad, 1; END

SET @bad = (SELECT STRING_AGG(CONCAT(code, ' ', label, ' (', ifsc, ')'), ', ') FROM @banks
             WHERE ifsc NOT LIKE '[A-Z][A-Z][A-Z][A-Z]0[A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9]');
IF @bad IS NOT NULL BEGIN SET @bad = CONCAT(N'ifsc: an IFSC looks like SBIN0001234 (4 letters, 0, 6 letters or digits): ', @bad); THROW 50013, @bad, 1; END
IF EXISTS (SELECT 1 FROM @firms WHERE legal_name LIKE N'%LEGAL NAME%' OR gstin LIKE '%XXXXX%')
    OR EXISTS (SELECT 1 FROM @banks WHERE ifsc LIKE 'XXXX%')
    THROW 50014, 'Replace the example rows with the real firm and bank details first', 1;
SET @bad = (SELECT STRING_AGG(b.code, ', ') FROM @banks b WHERE NOT EXISTS (SELECT 1 FROM @firms f WHERE f.code = b.code));
IF @bad IS NOT NULL BEGIN SET @bad = CONCAT(N'A bank account row uses a firm code that is not in the firms list: ', @bad); THROW 50015, @bad, 1; END

SET @bad = (SELECT STRING_AGG(f.code, ', ') FROM @firms f
             WHERE (SELECT COUNT(*) FROM @banks b WHERE b.code = f.code AND b.is_default = 1) <> 1);
IF @bad IS NOT NULL BEGIN SET @bad = CONCAT(N'Each firm needs exactly one bank account with is_default = 1: ', @bad); THROW 50016, @bad, 1; END

BEGIN TRANSACTION;

MERGE billing.firms AS t
USING @firms AS s
ON t.code = s.code
WHEN MATCHED THEN UPDATE SET
    legal_name = s.legal_name, gstin = s.gstin, state_code = s.state_code, address = s.address,
    phone = s.phone, email = s.email, is_active = 1
WHEN NOT MATCHED THEN INSERT (code, legal_name, gstin, state_code, address, phone, email)
    VALUES (s.code, s.legal_name, s.gstin, s.state_code, s.address, s.phone, s.email);

-- Bank accounts: clear the old default first (only one default per firm is allowed), then
-- add or update each listed account. Accounts no longer listed are hidden, not deleted.
UPDATE a SET is_default = 0
  FROM billing.firm_bank_accounts a
  JOIN billing.firms f ON f.firm_id = a.firm_id
 WHERE f.code IN (SELECT code FROM @firms) AND a.is_default = 1;

MERGE billing.firm_bank_accounts AS t
USING (
  SELECT f.firm_id, b.label, b.bank_name, b.account_no, b.ifsc, b.is_default, b.sort_order
    FROM @banks b JOIN billing.firms f ON f.code = b.code
) AS s
ON t.firm_id = s.firm_id AND t.account_no = s.account_no
WHEN MATCHED THEN UPDATE SET
    label = s.label, bank_name = s.bank_name, ifsc = s.ifsc, is_default = s.is_default,
    sort_order = s.sort_order, is_active = 1
WHEN NOT MATCHED BY TARGET THEN INSERT (firm_id, label, bank_name, account_no, ifsc, is_default, sort_order)
    VALUES (s.firm_id, s.label, s.bank_name, s.account_no, s.ifsc, s.is_default, s.sort_order)
WHEN NOT MATCHED BY SOURCE AND t.firm_id IN (SELECT f.firm_id FROM billing.firms f JOIN @firms x ON x.code = f.code)
    THEN UPDATE SET is_active = 0, is_default = 0;

-- Hide the demo firms from the Firm dropdown. Their test invoices stay until go-live cleanup (Day 10).
UPDATE billing.firms SET is_active = 0 WHERE code LIKE 'demo-%' AND is_active = 1;

/* ---------- Numbering ----------
   The NEXT number each firm should use this financial year, continuing from the old Excel files.
   Example: the last tax invoice in Excel was 245, so put 246.
   Numbers only ever move forward: a lower value than the database already has is ignored,
   so running this again can never reuse a number. Delete rows you don't need. */
MERGE billing.doc_sequences AS t
USING (
  SELECT f.firm_id, v.doc_type, v.fiscal_year, v.next_number
    FROM (VALUES
        ('firm-a', 'INV', '2026-27', 1),
        ('firm-a', 'QUO', '2026-27', 1),
        ('firm-a', 'PRO', '2026-27', 1),
        ('firm-b', 'INV', '2026-27', 1),
        ('firm-b', 'QUO', '2026-27', 1),
        ('firm-b', 'PRO', '2026-27', 1),
        ('firm-c', 'INV', '2026-27', 1),
        ('firm-c', 'QUO', '2026-27', 1),
        ('firm-c', 'PRO', '2026-27', 1)
         ) AS v (code, doc_type, fiscal_year, next_number)
    JOIN billing.firms AS f ON f.code = v.code
) AS s
ON t.firm_id = s.firm_id AND t.doc_type = s.doc_type AND t.fiscal_year = s.fiscal_year
WHEN MATCHED AND s.next_number > t.next_number THEN UPDATE SET next_number = s.next_number
WHEN NOT MATCHED THEN INSERT (firm_id, doc_type, fiscal_year, next_number)
    VALUES (s.firm_id, s.doc_type, s.fiscal_year, s.next_number);

COMMIT TRANSACTION;

-- What the web page will now show
SELECT f.code, f.legal_name, f.gstin, f.is_active,
       STRING_AGG(CONCAT(s.doc_type, ' next ', s.next_number), ', ') AS numbering_2026_27
  FROM billing.firms AS f
  LEFT JOIN billing.doc_sequences AS s ON s.firm_id = f.firm_id AND s.fiscal_year = '2026-27'
 GROUP BY f.code, f.legal_name, f.gstin, f.is_active
 ORDER BY f.is_active DESC, f.legal_name;

SELECT f.code, a.label, a.bank_name, a.account_no, a.ifsc, a.is_default
  FROM billing.firm_bank_accounts a
  JOIN billing.firms f ON f.firm_id = a.firm_id AND f.is_active = 1
 WHERE a.is_active = 1
 ORDER BY f.code, a.is_default DESC, a.sort_order;
