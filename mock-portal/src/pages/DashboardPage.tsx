import { useEffect, useState } from "react";

import { DASHBOARD_LOAD_DELAY_MS } from "../config";
import { loadCandidates } from "../lib/candidates";
import type { Candidate } from "../lib/types";

export function DashboardPage() {
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);

  // The delay simulates a slow API so automation must wait for the data to appear.
  useEffect(() => {
    const timer = window.setTimeout(() => setCandidates(loadCandidates()), DASHBOARD_LOAD_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (candidates === null) {
    return (
      <section>
        <h1>Dashboard</h1>
        <div id="dashboard-spinner" className="spinner" role="status" aria-label="Loading dashboard data" />
      </section>
    );
  }

  const relocatable = candidates.filter((c) => c.willingToRelocate).length;
  const recent = candidates.slice(-5).reverse();

  return (
    <section id="dashboard-data">
      <h1>Dashboard</h1>
      <div className="stats">
        <div className="card">
          <p className="muted">Total candidates</p>
          <p className="stat" id="stat-total">
            {candidates.length}
          </p>
        </div>
        <div className="card">
          <p className="muted">Open to relocation</p>
          <p className="stat" id="stat-relocate">
            {relocatable}
          </p>
        </div>
      </div>
      <h2>Recent candidates</h2>
      <ul className="plain-list">
        {recent.map((c) => (
          <li key={c.id}>
            {c.fullName} <span className="muted">{c.currentRole}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
