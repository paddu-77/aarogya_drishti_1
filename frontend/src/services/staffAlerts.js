export async function collectStaffAlerts(api, user) {
  const notes = [];
  const summary = await api.get("/dashboard/summary").then(function (res) { return res.data.counts; }).catch(function () { return null; });
  if (summary) {
    if (user.role === "MEDICAL_OFFICER" && summary.pending_reviews) notes.push({ key: "hdr.pendingReviews", n: summary.pending_reviews, to: "/reviews" });
    if (summary.urgent_referrals && user.role !== "DISTRICT_ADMIN") notes.push({ key: "hdr.urgentReferrals", n: summary.urgent_referrals, to: "/referrals" });
    if (summary.missed_appointments && user.role === "NAVIGATOR") notes.push({ key: "hdr.missedAppointments", n: summary.missed_appointments, to: "/navigation" });
    if (summary.pending_followups && (user.role === "NAVIGATOR" || user.role === "HEALTH_WORKER")) {
      notes.push({ key: "hdr.openFollowups", n: summary.pending_followups, to: user.role === "HEALTH_WORKER" ? "/follow-ups" : "/navigation" });
    }
    if (summary.upcoming_appointments && user.role !== "DISTRICT_ADMIN") notes.push({ key: "hdr.upcomingAppointments", n: summary.upcoming_appointments, to: "/appointments" });
  }
  if (user.role === "MEDICAL_OFFICER" || user.role === "NAVIGATOR") {
    const [escalated, overdue] = await Promise.all([
      api.get("/referrals", { params: { escalated: 1 } }),
      api.get("/referrals", { params: { overdue: 1 } }),
    ]).catch(function () { return [{ data: [] }, { data: [] }]; });
    if (escalated && escalated.data && escalated.data.length) notes.push({ key: "ins.hdrEscalated", n: escalated.data.length, to: "/referrals" });
    if (overdue && overdue.data && overdue.data.length) notes.push({ key: "ins.hdrOverdue", n: overdue.data.length, to: "/referrals" });
  }
  return notes;
}
