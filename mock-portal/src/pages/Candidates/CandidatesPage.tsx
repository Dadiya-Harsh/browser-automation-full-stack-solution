import { useState } from "react";

import { PAGE_SIZE } from "../../config";
import { loadCandidates, pageCount, paginate, searchCandidates } from "../../lib/candidates";
import { downloadCsv } from "../../lib/csv";

export function CandidatesPage() {
  const [candidates] = useState(loadCandidates);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  const matches = searchCandidates(candidates, query);
  const totalPages = pageCount(matches.length, PAGE_SIZE);
  const currentPage = Math.min(page, totalPages);
  const rows = paginate(matches, currentPage, PAGE_SIZE);

  function handleSearch(value: string) {
    setQuery(value);
    setPage(1);
  }

  return (
    <section>
      <h1>Candidates</h1>
      <div className="row toolbar">
        <div className="field">
          <label htmlFor="search">Search candidates</label>
          <input id="search" name="search" type="search" value={query} onChange={(event) => handleSearch(event.target.value)} />
        </div>
        <button type="button" id="export-csv" className="btn" onClick={() => downloadCsv(matches)}>
          Export CSV
        </button>
      </div>
      <table id="candidates-table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Email</th>
            <th scope="col">Role</th>
            <th scope="col">Experience</th>
            <th scope="col">Skills</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td>{c.fullName}</td>
              <td>{c.email}</td>
              <td>{c.currentRole}</td>
              <td>{c.yearsOfExperience} yrs</td>
              <td>{c.skills}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="muted">No candidates match your search.</p>}
      <div className="row pager">
        <button type="button" id="prev-page" className="btn" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
          Previous
        </button>
        <span id="page-indicator">
          Page {currentPage} of {totalPages}
        </span>
        <button type="button" id="next-page" className="btn" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>
          Next page
        </button>
      </div>
    </section>
  );
}
