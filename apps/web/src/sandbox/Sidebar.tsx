/** Explains real staff, exact authorization, wallet and independent owner boundaries. */
export function WorkforceSidebar({ treasury }: { treasury: boolean }) {
  return (
    <aside id="workforce-purpose" data-tour-id="workforce-purpose">
      <h2>About This Demo</h2>
      <p>
        {treasury
          ? 'Prepare a vault transfer, collect independent Safe-owner signatures and observe settlement.'
          : 'Manage token operations, collect independent admin-Safe signatures and observe the confirmed operation status.'}
      </p>
      <details open>
        <summary>Four Separate Steps</summary>
        <ol>
          <li>Staff SSO identifies you.</li>
          <li>Fresh proof authorizes one exact request.</li>
          <li>Your canonical wallet signs the unchanged intent.</li>
          <li>
            Safe quorum and authoritative confirmation determine the outcome.
          </li>
        </ol>
      </details>
      <details>
        <summary>Creation and Assignment</summary>
        <p>
          Creation is an explicit administrator delegation. Save and reserve
          exact material, review its fresh authorization and governance receipt,
          then have the Console administrator assign the new resource. Sign in
          again before using it. Accepted creation is separate from deployment
          and settlement.
        </p>
      </details>
      <details>
        <summary>Independent Owners</summary>
        <p>
          Each owner signs in with their own provider identity and wallet. Sign
          out to hand off to another test owner, then reopen the same proposal.
          Repeating one owner does not meet quorum.
        </p>
      </details>
      <details>
        <summary>Sandbox Boundaries</summary>
        <p>
          This page uses real sandbox APIs once configured. Setup and complete
          Auth0/Cognito journeys remain unverified until tested. It never
          switches to fixtures after an error.
        </p>
      </details>
    </aside>
  );
}
