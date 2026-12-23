# Phase 7 Dashboard Accuracy Report

## Scope and evidence

Dashboard figures are computed from PostgreSQL in `dashboardController` and `patientPortalController`; no client-side sample or fallback totals are used. Existing access filtering remains based on the authenticated staff role and patient identity.

| Role | Scope checked |
|---|---|
| Health Worker | Own PHC |
| Medical Officer | All active-patient clinical review scope |
| Specialist | Assigned referral/appointment patients |
| Patient Navigator | Assigned tasks/referrals and eligible unassigned PHC tasks |
| District Admin | Aggregate dashboard; small-cell groups suppressed |
| Patient | Patient ID from verified token only |

## Accuracy checks

- For each of the five staff roles, automated tests verified that village, PHC, and status screening-chart totals equal the role-scoped `total_screenings`, and referral-status totals equal the role-scoped referral count.
- For the District Admin, tests verified that all non-zero chart cells meet the configured threshold and that no patient-level fields are returned.
- For the patient role, summary counts were compared to separate PostgreSQL queries constrained to the patient ID from the signed JWT.
- The coordination suite independently verified Health Worker, Medical Officer, Specialist, Navigator, and District Admin count/scope behavior.
- The District Admin dashboard continues to omit recent staff activity and patient list access remains denied.

## Privacy change

The former staff-summary response included small unfiltered village/PHC and status groups for District Admin. Small cells are now omitted from all District Admin chart series, including monthly groups, based on the number of distinct patients in each group (rather than the number of screening or referral records). A shared threshold helper uses a default/minimum of five and honors a larger valid `SMALL_CELL_THRESHOLD`. Total district counts remain aggregate totals; chart breakdowns may therefore sum to less than the total when cells are suppressed. The dashboard displays a privacy note with the threshold.

## Localization change

Backend chart data now includes a `YYYY-MM` key. The frontend formats that month in the selected locale instead of relying on English PostgreSQL `Mon YY` labels. The month formatter was checked in English and Telugu.

## Test results

- Authorization/dashboard suite: 242 passed, 0 failed.
- Coordination suite: 96 passed, 0 failed.
- E2E scenario: 23/23 steps passed.
- Browser: patient dashboard loaded from the patient session; six counts and upcoming appointment were rendered; the empty screening state and navigation labels rendered in Telugu.

## Limitations

The authenticated visual browser walk-through covered the patient dashboard and empty screening state, not every staff role's visual dashboard. The five staff roles were verified through authenticated API tests and database-backed coordination tests. Deployment-specific production dashboards still require verification against the final configured domains.
