import type { Proposal, Snapshot } from '@starter/contracts';
import type { Journey } from '../components/Experience.js';

/** Turns fixture quorum state into guidance without treating a staff role as an owner signature. */
export function treasuryJourney(
  state: Snapshot,
  proposal: Proposal | undefined,
  role: string,
): Journey {
  const p = proposal,
    valid = p?.state !== 'stale',
    count = valid ? (p?.simulatedApprovals.length ?? 0) : 0;
  const steps = [
    { label: 'Prepare Transfer', complete: !!p },
    { label: 'First Owner', complete: count >= 1 },
    { label: 'Second Owner', complete: count >= 2 },
    {
      label: 'Submit Transfer',
      complete:
        !!p && ['pending', 'confirmed', 'failed', 'unknown'].includes(p.state),
    },
    { label: 'Confirm Outcome', complete: p?.state === 'confirmed' },
  ];
  const base = { steps };
  if (!p)
    return ['proposer', 'admin'].includes(role)
      ? {
          ...base,
          title: 'Prepare Your First Transfer',
          description:
            'The demo vault starts with test funds. Choose the approved counterparty and an exact amount to freeze for review.',
          action: 'Go to Proposal Form',
          target: 'proposal-form',
        }
      : {
          ...base,
          title: 'A Proposer Starts the Transfer',
          description:
            'Owners review the same prepared operation. Viewers can inspect records, but cannot create or approve them.',
          action: 'Continue as Proposer',
          actor: 'proposer',
        };
  if (p.state === 'awaiting_quorum') {
    const remaining = state.vault.owners.find(
      (owner) => !p.simulatedApprovals.includes(owner),
    );
    if (role === 'signer' && !p.simulatedApprovals.includes(state.actor))
      return {
        ...base,
        title: count
          ? 'Your Independent Approval Is Needed'
          : 'Review as the First Owner',
        description:
          'Check the amount, destination and Safe below. Each owner can count once toward the two required approvals.',
        action: 'Review Your Operation',
        target: 'operation-review',
      };
    return {
      ...base,
      title: count
        ? 'One Approval Is Not Enough'
        : 'Ask the First Owner to Review',
      description: count
        ? 'Continue as another owner. Repeating the same owner’s approval cannot advance quorum.'
        : 'The proposer cannot sign for an owner. Continue as Owner One to inspect this frozen transfer.',
      action: `Continue as ${remaining === 'owner1' ? 'Owner One' : remaining === 'owner2' ? 'Owner Two' : 'Owner Three'}`,
      actor: remaining,
    };
  }
  if (p.state === 'ready')
    return ['proposer', 'admin'].includes(role)
      ? {
          ...base,
          title: 'Two Owners Approved: Review and Submit',
          description:
            'Quorum permits submission; it is not confirmed settlement. The saved transfer will then be tracked separately.',
          action: 'Review Submission',
          target: 'operation-review',
        }
      : {
          ...base,
          title: 'Return to the Proposer to Submit',
          description:
            'Your simulated owner approval is saved. The proposer now submits the exact operation.',
          action: 'Continue as Proposer',
          actor: 'proposer',
        };
  if (['pending', 'unknown'].includes(p.state))
    return {
      ...base,
      title:
        p.state === 'unknown'
          ? 'The Transfer Outcome Is Unresolved'
          : 'Following the Submitted Transfer',
      description:
        'Refresh this existing operation. Do not submit another transfer to resolve an unknown result.',
      action: 'Refresh Saved Status',
      target: 'refresh',
    };
  return ['proposer', 'admin'].includes(role)
    ? {
        ...base,
        title:
          p.state === 'confirmed'
            ? 'Your Treasury Walkthrough Is Complete'
            : p.state === 'stale'
              ? 'Prepare a Fresh Review'
              : 'This Transfer Did Not Complete',
        description:
          p.state === 'confirmed'
            ? 'The synthetic transfer is confirmed. You can deliberately start another review to explore a different outcome.'
            : 'Inspect the saved record, then prepare a new proposal. Old approvals cannot authorize a changed review.',
        action: 'Start Another Proposal',
        target: 'new-proposal',
      }
    : {
        ...base,
        title: 'Review the Saved Outcome',
        description:
          'The proposer can prepare the next transfer when needed. Saved owner approvals never transfer to a new review.',
        action: 'Continue as Proposer',
        actor: 'proposer',
      };
}
