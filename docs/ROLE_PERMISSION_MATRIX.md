# Role and Permission Matrix

This summarizes the existing API authorization model; the route middleware and patient-scope helper remain authoritative.

| Capability | Health Worker | Medical Officer | Specialist | Patient Navigator | District Admin | Patient |
|---|---|---|---|---|---|---|
| Patient-identifiable data | Own PHC scope | Clinical access across PHCs | Assigned referral/appointment scope | Assigned follow-up/allowed PHC task scope | No patient-level listing; aggregate only | Own account only |
| Register patient / consent | Yes | Yes | No | No | No | No |
| Create screening / capture images | Yes | Yes | No | No | No | No |
| AI analysis | Initiate/see protected structured advisory | Clinical review access | Assigned-case access | No raw/provider payload | No clinical payload | Explicitly released result only |
| Signed clinical review | No | Yes | Assessment/recommendation role | No | No | No |
| Referral and specialist assessment | Referral visibility by scope | Create/coordinate | Assigned referral assessment | Follow-up coordination | Aggregate only | Own released referral details |
| Navigation tasks/contact | Health Worker task surface | Coordinate/oversight | Assigned-case context | Main task workflow | Aggregate only | Own notifications/status |
| Users and roles | No | No | No | No | Administer | No |
| District analytics/export/audit | No | No | No | No | Aggregate/admin routes | No |
| Patient portal | No | No | No | No | No | Own profile and explicitly released clinical information |

Access is checked server-side; client-supplied patient IDs do not define authorization. Patient portal handlers derive identity from the authenticated patient session. Raw AI response data, internal notes and unreleased assessments are restricted from patient output. District aggregates apply small-cell suppression.

Automated role-route tests passed as part of the 242-check authentication/access suite. Full manual UI validation for all six roles remains incomplete; see [PHASE_10_ROLE_VERIFICATION.md](./PHASE_10_ROLE_VERIFICATION.md).

