/*
  V003: yearly February-to-January archive windows (ADR 0003, amended 2026-12-18).

  - archive_manifest: one row per firm per window (period_start .. period_end)
    instead of one per financial year.
  - opening_balances: several rows per party and year, told apart by source, so the
    archive job can record the net of the rows it removed ('ARCHIVED').

  Both tables are still empty (the archive job arrives on Day 9). The guard below stops
  the migration rather than reshaping tables that already hold data.

  Run with sqlcmd -b so the first error stops the script.
*/

SET XACT_ABORT ON;
GO

IF EXISTS (SELECT 1 FROM billing.archive_manifest) OR EXISTS (SELECT 1 FROM billing.opening_balances)
    THROW 50003, 'V003 expects archive_manifest and opening_balances to be empty. Stop and review before migrating.', 1;
GO

BEGIN TRANSACTION;

/* ---------- archive_manifest: per February-to-January window ---------- */

ALTER TABLE billing.archive_manifest DROP CONSTRAINT uq_archive;
ALTER TABLE billing.archive_manifest DROP COLUMN fiscal_year;

ALTER TABLE billing.archive_manifest ADD
    period_start       DATE NOT NULL,   -- 1 Feb (the first run also covers anything older; see is_first_run)
    period_end         DATE NOT NULL,   -- 31 Jan
    is_first_run       BIT  NOT NULL CONSTRAINT df_arc_first DEFAULT (0),
    kept_pending_count INT  NOT NULL CONSTRAINT df_arc_kept  DEFAULT (0);  -- unpaid invoices copied but left in Azure
GO

ALTER TABLE billing.archive_manifest ADD
    CONSTRAINT uq_archive_period UNIQUE (firm_id, period_start),
    CONSTRAINT ck_archive_period CHECK (period_end > period_start);

/* ---------- opening_balances: allow one row per source ---------- */

ALTER TABLE billing.opening_balances DROP CONSTRAINT pk_opening_balances;
GO

ALTER TABLE billing.opening_balances ADD
    as_of_date DATE NULL;   -- for ARCHIVED rows: the end of the archived window
GO

ALTER TABLE billing.opening_balances ADD
    CONSTRAINT pk_opening_balances PRIMARY KEY (firm_id, party_id, fiscal_year, source),
    CONSTRAINT ck_ob_source CHECK (source IN ('CARRY_FORWARD', 'MIGRATION', 'ARCHIVED')),
    CONSTRAINT ck_ob_as_of  CHECK (source <> 'ARCHIVED' OR as_of_date IS NOT NULL);

COMMIT;
GO

/*
  No view changes are needed: billing.v_party_balance already sums every
  opening_balances row for a party and year, so an 'ARCHIVED' row simply replaces the
  invoices and payments it stands for and the closing balance stays the same.
*/
