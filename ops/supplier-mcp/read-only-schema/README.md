# Supplier MCP database expansion and rollback

**Prepared only. No production authorization.** These files sit outside automatic migration directories. They do not register a deployment, create a webhook, copy preview data, grant consent or enable sending.

## Scope

| Object | Purpose |
| --- | --- |
| supplier_conversations | Channel and peer identity, optional contact link |
| supplier_messages | Message records with unique provider IDs |
| contact_consents | Timestamped WhatsApp consent evidence |
| whatsapp_consent_audit | Independent audit records |
| whatsapp_suppressions | Channel and peer suppression |
| idx_wa_messages_conversation | Conversation and creation time |
| idx_wa_consent_contact | Contact and consent time |

Only the two new history and consent tables have cascading parent deletes. Removing a conversation can remove its messages. Removing a contact can remove its consent records and clear its conversation links. No such operations run here. Review retention and existing deletion paths before enabling writers. Keep dispatch tables, outbound credentials, send tools and jobs outside this change. An empty suppression or consent table is never permission to send.

## Rehearsal

From the repository root with Node 24, run

    node ops/supplier-mcp/read-only-schema/validate.mjs

This uses an in-memory SQLite database with synthetic records. For a full schema rehearsal supply two trusted local SQL files as arguments, first the existing schema only, then the seven preview definitions only. Never use a data export as a fixture. Optional inputs execute only in memory. No network calls or Cloudflare credentials are required.

On 2026-12-26 both the minimal fixture and the schema-only reproduction of the 15 existing production objects passed. Tests compared all seven definitions against preview, preserved original objects and seeded rows, simulated failure after each statement, rejected replay, checked empty tables, foreign keys, constraints, history isolation, grant evidence, revocation priority, suppression and sending denial. The old supplier read path worked with populated new tables intact. This is a local SQL rehearsal. No live D1 write, traffic switch, remote recovery or production data validation was performed.

## Remote D1 rehearsal on 2026-12-26

Revision 5650068 passed on a newly created disposable D1 database using a schema-only baseline and synthetic data. No production queries, application deployment, live messages or traffic changes were part of this remote rehearsal.

- Confirmed the target identity before writes. Verified 15 baseline definitions, a synthetic supplier and contact, no target objects, no foreign key violations and a clean quick check.
- Forced a conflicting CREATE after each of the seven successive prefixes. All seven single-request D1 SQL batches rolled back to the baseline. The rehearsal used the D1 REST query endpoint with multiple statements in one request. The Worker binding executor shown below was not invoked.
- Applied the full migration once. All 22 definitions matched the expected schema. All five new tables were empty. A repeat attempt failed safely.
- Inserted one synthetic record per table. The correct channel returned one inbound message, another channel returned none, and eligibility showed suppression, do-not-contact and no grant.
- Replayed the previous supplier query. The original result and all five new records were unchanged. Foreign keys and quick check passed.
- Tested Time Travel separately on the disposable database. The pre-expansion bookmark restored the original 15 definitions and seeded records. Verified all seven added objects were absent. Deleted the disposable database and verified its removal.

These results cover the database only. Use the same tested transaction path or rehearse the selected executor before a release. Repeat target-specific checks, recovery preparation and authorization at release time.

## Release gates for a separately approved change

1. Verify the target account and database against the approved inventory. Never repoint the preview Worker. Rehearse the exact batch on a disposable D1 database with the current schema first. Freeze schema changes and relevant writers. Keep the new integration disabled and record the existing application version, routing, binding names and feature flags privately.
2. Execute each statement in check.sql separately and inspect the results. Expect no foreign key violations, successful zero-row column probes and zero target objects for a fresh expansion. Check for colliding names including views, indexes or triggers. If seven objects already match exactly, skip expansion and verify. On any partial set, incompatible definition or unexpected object, stop and investigate. Do not mask drift with IF NOT EXISTS.
3. Confirm PRAGMA quick_check returns ok. Record supplier and contact counts and a D1 Time Travel bookmark immediately before the batch. Verify the recovery window and an access-controlled backup with a tested restoration procedure. Keep bookmarks and data outside Git. If any check fails, stop.
4. Only after explicit production approval, use a controlled migration executor bound solely to the approved database. Submit the seven statements of expand.sql in order as one D1 batch. Do not run one HTTP request per statement or send transaction-control SQL. The following illustrates the executor logic with reviewed SQL supplied as text. It is not connected to a route.

       const statements = sql.trim().split(/;\s*/).filter(Boolean)
       if (statements.length !== 7) throw Error("Unexpected migration")
       await db.batch(statements.map(statement => db.prepare(statement)))

5. Before enabling any writer, repeat check.sql and compare all seven definitions against expand.sql. Run verify.sql. Expect five zero counts on first application, no foreign key failures and quick_check ok. Verify original counts and definitions are unchanged. On an already populated installation, compare against the recorded baseline instead of expecting zero. Verify the original supplier flow, administrator-only reads, wrong-channel isolation and sending denial. Keep activation and outbound permissions separate from this schema change.

## Rollback decision table

| Event | Recovery and verification |
| --- | --- |
| Batch fails | Keep the integration off. D1 rolls back a failed batch. Repeat check.sql, compare the original catalog and counts, and confirm integrity before considering a retry. |
| Timeout or unknown result | Never retry blindly. Reconnect and inspect the seven names and definitions. Zero means no expansion. Seven matching objects means verify the committed change. Freeze on partial or divergent results. |
| Application regression after commit | Disable the new integration and its writers. Restore the recorded application version, routes and bindings if changed. If only SQL ran, keep the prior application in place. Retain all seven objects and their records. Verify older supplier reads and counts, integrity, authentication and absence of dispatch permission. |
| Suspected corruption or lost records | Stop affected writes. Preserve a fresh backup and incident timeline. Rehearse recovery on an isolated copy, reconcile later writes across all tables and obtain separate authorization before whole-database recovery. Time Travel can rewind unrelated shipments, staff and supplier changes. Validate counts, constraints, audit and suppression records before resuming. |

There is no destructive down script. A committed expansion is rolled back operationally by reverting use of the new schema. Any later physical removal requires its own retention review, backup, dependency analysis and approval.

[Cloudflare D1 transactions and integrity checks](https://developers.cloudflare.com/d1/sql-api/sql-statements/) · [D1 recovery bookmarks](https://developers.cloudflare.com/api/d1/time-travel/methods/get-bookmark/)
