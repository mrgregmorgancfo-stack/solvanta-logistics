# Solvanta Logistics integration register

## Current release
Feature branch: `feature/supplier-management`; draft PR #2; tested application commit `b813d1075f8cef1e989736188be35a63d743c0c7`. Production base `66316af2d746184258f95689c26db5efff85167d`. No production merge at time of record.

## Architecture
Cloudflare Pages with authenticated API, D1 binding `DB`, separate preview and production databases, signed sessions and administrator-only supplier routes. Tables: staff_users, shipments, shipment_events, suppliers, supplier_contacts. View: supplier_directory. Secrets must remain in environment configuration, never this register.

## Acceptance record — 2026-12-26
User-reported preview milestones passed: API health; unauthenticated protection; administrator login; supplier dashboard; supplier creation; contact creation; WhatsApp link generation; search/filter and single-page controls; editing/deletion including do-not-contact suppression; shipment creation, update, timeline, public tracking, navigation and session regression. Automated GitHub workflow 51828924410 reported success. These are milestone results, not exhaustive security or load testing.

## Release gates
Clean up preview shipment SL-TEST-001; test navigation across more than 50 records; verify preview access restrictions, production bindings and credentials, backup/rollback readiness; review host-based bootstrap selection; approve merge; run production smoke tests. Cloudflare dashboard access from ChatGPT is read-only.

## Planned ChatGPT supplier integration
Not implemented. Use an authenticated remote MCP server backed by the existing supplier API/D1, with least-privilege scopes, tenant/role enforcement, explicit approval for outbound messages, audit logging and no exposed credentials. Proposed tools: list/search suppliers, get supplier and contacts, create/update suppliers and contacts, draft/send approved WhatsApp messages, list conversations and message status. Use official WhatsApp Business Platform, documented opt-in and template requirements, enforce do_not_contact server-side, validate webhook signatures, deduplicate events and message requests. Store conversation history, consent, delivery state and provider IDs with retention controls. Confirm workspace custom app support and business account configuration before implementation. No automatic unsolicited messaging.

## Rollback
Before release, verify D1 backup/recovery point and record previous production deployment. If smoke tests fail, restore previous application deployment and assess database changes separately; do not blindly restore a database containing new business transactions.
