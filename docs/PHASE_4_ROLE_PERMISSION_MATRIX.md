# Phase 4 Role and Permission Matrix

This matrix describes the existing backend-enforced scope together with Phase 4 route additions. Sidebar visibility is not the security boundary; APIs enforce authentication, role, PHC, referral, task, or patient ownership checks.

| Capability / data | Health Worker | Medical Officer | Specialist | Patient Navigator | District Admin | Patient |
|---|---|---|---|---|---|---|
| Dashboard | Own-PHC summary and recent screenings | Cross-PHC clinical summary and review queue | Assigned-care summary and referrals | Assigned/claimable workflow summary | Aggregate District Monitoring | Own patient dashboard |
| Patient list/details | Assigned PHC | Cross-PHC, per confirmed existing policy | Assigned referrals/appointments only | Assigned patients and eligible PHC claim queue | No identifiable patient API | Own records only through patient portal |
| Register patient / capture screening | Yes, existing PHC and consent rules | Yes, existing permission | No | No | No | No staff registration API |
| Screening history | New read-only list and details, own PHC | Existing review workflow across PHCs | Only scoped assigned-care records | Scoped existing access only | Aggregate counts, no identifiable list | Own history |
| Follow-up tasks | New read-only PHC-scoped list; cannot claim or update tasks | Existing navigation workflow | No Navigator task access | Assigned tasks and existing PHC claim queue; permitted workflow actions | Aggregate reporting only | Own released reminders |
| Medical Officer review | Cannot sign reviews | Review, approve/reject, defer/recapture, referral workflow | Cannot sign MO review | Cannot sign MO review | No clinical case access | Review status only |
| Referrals | Existing scoped view | Cross-PHC clinical referral management | Assigned referrals only | Assigned/eligible referral tracking | Aggregate referral analytics | Own referral status; assessment/recommendation only after release |
| Consultations | No creation/release permission | Existing consultation access; may release within patient scope | Assigned consultation access; may release own consultation | Existing permitted view/actions only | No consultation access | Released summary only; no internal notes |
| Diagnostics and biopsy | No clinician diagnosis/report-release action | Existing authorized clinical workflow | Assigned-care workflow | Existing follow-up/status workflow | Aggregate statistics only | Own permitted/released status and reports |
| District analytics, staff, exports | No | Existing district analytics API access where authorized | No | No | PHC/date/status-filtered aggregates, staff administration, audit, exports | No |
| Patient portal | No | No | No | No | No | Separate OTP-authenticated portal; own records only |
| Offline synchronization | Existing staff sync permissions | Existing staff sync permissions | Existing staff sync permissions | Existing staff sync permissions | Existing staff sync permissions | No |

## Backend enforcement

- Staff authentication reloads current role and Health Worker PHC from PostgreSQL on each request.
- `scopeSql()` and `canAccessPatient()` continue to apply PHC, assignment, or referral boundaries. The user's requested Medical Officer cross-PHC clinical review scope is unchanged.
- District Admin remains excluded from identifiable patient routes; district reporting uses aggregate-only APIs and suppression rules.
- Patient portal APIs remain mounted behind patient authentication and are scoped by the authenticated patient account, not a client-supplied patient ID.
- The Health Worker task endpoint is explicitly Health Worker-only and read-only; existing Navigator write/claim APIs remain restricted.
- Release routes require Specialist or Medical Officer roles, verify patient/referral access, and further require Specialist ownership where applicable.
- Raw AI `raw_response`, MO clinical impressions, review observations, and unreleased consultation information are omitted from patient/staff HTTP projections as appropriate.

## Principal frontend routes

- Health Worker: `/`, `/patients`, `/screening/new`, `/screening-history`, `/follow-ups`, `/ai-results`, `/referrals`, `/appointments`, `/sync`.
- Medical Officer: `/`, `/patients`, `/screening/new`, `/ai-results`, `/reviews`, `/cases/:id`, `/referrals`, `/appointments`, `/telemedicine`, `/diagnostics`, `/navigation`.
- Specialist: `/`, `/patients` (assignment-scoped), `/ai-results`, `/referrals`, `/appointments`, `/telemedicine`, `/diagnostics`.
- Patient Navigator: `/`, `/patients` (assignment-scoped), `/referrals`, `/appointments`, `/telemedicine`, `/diagnostics`, `/navigation`.
- District Admin: `/` and `/district` use the existing District Monitoring page; `/users`, `/audit`, `/sync`.
- Patient: separate `/patient` tree, including profile, appointments, screening history/reports, referrals, diagnostics, follow-ups, notifications, and help.
