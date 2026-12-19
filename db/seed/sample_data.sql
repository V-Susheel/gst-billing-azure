/*
  Fictional sample data for development and demos.
  Every firm, GSTIN, party and amount here is made up.
  Never put real business data in this repository.
*/

SET NOCOUNT ON;

INSERT billing.firms (code, legal_name, gstin, state_code, address, phone, email, bank_name, bank_account_no, bank_ifsc)
VALUES
 ('demo-instruments', N'Demo Instruments',  '36AAAAA0000A1Z5', '36', N'Plot 1, Sample Industrial Estate, Hyderabad, Telangana 500001', '9000000001', 'accounts@example.com', N'Sample Bank', '000000000001', 'SMPL0000001'),
 ('demo-electronics', N'Demo Electronics',  '36BBBBB1111B1Z5', '36', N'Plot 2, Sample Industrial Estate, Hyderabad, Telangana 500001', '9000000002', 'billing@example.com',  N'Sample Bank', '000000000002', 'SMPL0000001');

INSERT billing.parties (name, gstin, state_code, billing_address, shipping_address, phone, is_customer, is_supplier)
VALUES
 (N'Example Pharma Pvt Ltd',     '36CCCCC2222C1Z5', '36', N'Genome Valley, Hyderabad, Telangana', NULL,                              '9000000010', 1, 0),  -- intra-state => CGST+SGST
 (N'Sample Labs LLP',            '29DDDDD3333D1Z5', '29', N'Whitefield, Bengaluru, Karnataka',    N'Unit 4, Peenya, Bengaluru',      '9000000011', 1, 0),  -- inter-state => IGST
 (N'Test Components Suppliers',  '27EEEEE4444E1Z5', '27', N'MIDC Bhosari, Pune, Maharashtra',     NULL,                              '9000000012', 0, 1);

INSERT billing.items (name, hsn_sac, unit, default_rate, gst_rate)
VALUES
 (N'Digital pressure gauge 0-10 bar', '90262000', 'NOS', 4500.00, 18),
 (N'Temperature transmitter PT100',   '90251990', 'NOS', 7800.00, 18),
 (N'Calibration service',             '998346',   'NOS', 2500.00, 18);

-- Continue numbering from where the old Excel files stopped (example: next invoice is 101)
INSERT billing.doc_sequences (firm_id, doc_type, fiscal_year, next_number)
SELECT firm_id, 'INV', '2026-27', 101 FROM billing.firms WHERE code = 'demo-instruments';

-- Bank accounts (needs V004): each demo firm's account as its default, plus a second one for
-- Demo Instruments to show the bank choice on the invoice page.
INSERT billing.firm_bank_accounts (firm_id, label, bank_name, account_no, ifsc, is_default, sort_order)
SELECT f.firm_id, LEFT(f.bank_name, 60), f.bank_name, f.bank_account_no, f.bank_ifsc, 1, 1
  FROM billing.firms f
 WHERE f.code LIKE 'demo-%' AND f.bank_account_no IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM billing.firm_bank_accounts a WHERE a.firm_id = f.firm_id);

INSERT billing.firm_bank_accounts (firm_id, label, bank_name, account_no, ifsc, is_default, sort_order)
SELECT firm_id, N'Example Bank, Ameerpet', N'Example Bank, Ameerpet', '000000000099', 'EXMP0000002', 0, 2
  FROM billing.firms WHERE code = 'demo-instruments'
   AND NOT EXISTS (SELECT 1 FROM billing.firm_bank_accounts a WHERE a.account_no = '000000000099');
