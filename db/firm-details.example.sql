/*
  Real firm details for the deployed database. DO NOT COMMIT the filled-in copy.

  1. Copy this file to db/local/firm-details.sql   (db/local/ is git-ignored)
  2. Fill in each firm exactly as it should print on the invoice header
  3. Run it against the PRODUCTION database at go-live:
       sqlcmd -S <server> -d <db> --authentication-method ActiveDirectoryDefault -i db/local/firm-details.sql

  code: lowercase letters, digits and dashes only; used in file paths, e.g. firm-a/2026-27/INV-0101.xlsx
  address: use CHAR(10) between lines, e.g. N'Line 1' + CHAR(10) + N'Line 2'
*/

SET NOCOUNT ON;

MERGE billing.firms AS t
USING (VALUES
    ('firm-a', N'FIRM A LEGAL NAME', '36XXXXX0000X1Z0', '36', N'Address line 1' + CHAR(10) + N'City - PIN', '9xxxxxxxxx', NULL, N'Bank name, branch', '000000000000', 'XXXX0000000'),
    ('firm-b', N'FIRM B LEGAL NAME', '36XXXXX0000X1Z0', '36', N'Address line 1' + CHAR(10) + N'City - PIN', '9xxxxxxxxx', NULL, N'Bank name, branch', '000000000000', 'XXXX0000000'),
    ('firm-c', N'FIRM C LEGAL NAME', '36XXXXX0000X1Z0', '36', N'Address line 1' + CHAR(10) + N'City - PIN', '9xxxxxxxxx', NULL, N'Bank name, branch', '000000000000', 'XXXX0000000')
) AS s (code, legal_name, gstin, state_code, address, phone, email, bank_name, bank_account_no, bank_ifsc)
ON t.code = s.code
WHEN MATCHED THEN UPDATE SET
    legal_name = s.legal_name, gstin = s.gstin, state_code = s.state_code, address = s.address,
    phone = s.phone, email = s.email, bank_name = s.bank_name, bank_account_no = s.bank_account_no, bank_ifsc = s.bank_ifsc
WHEN NOT MATCHED THEN INSERT (code, legal_name, gstin, state_code, address, phone, email, bank_name, bank_account_no, bank_ifsc)
    VALUES (s.code, s.legal_name, s.gstin, s.state_code, s.address, s.phone, s.email, s.bank_name, s.bank_account_no, s.bank_ifsc);

-- Continue numbering from the last invoice number used in the old Excel files (next number shown)
-- INSERT billing.doc_sequences (firm_id, doc_type, fiscal_year, next_number)
-- SELECT firm_id, 'INV', '2026-27', <next number> FROM billing.firms WHERE code = 'firm-a';
