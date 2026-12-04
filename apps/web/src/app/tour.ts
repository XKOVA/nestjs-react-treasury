import type { Proposal, Snapshot } from '@starter/contracts';
import type { Journey } from '../components/Experience.js';
import {
  handoffTour,
  welcomeTour,
  type DemoTourStage,
} from '../components/DemoTour.js';

/** Teaches proposer, independent owner and submission stages from the vault's validated state. */
export function treasuryTour(
  state: Snapshot | undefined,
  proposal: Proposal | undefined,
  journey: Journey | undefined,
  role: string,
): DemoTourStage {
  if (!state || !journey)
    return welcomeTour(
      'Team Treasury',
      'proposer',
      'Prepare an exact vault transfer, review it as two independent owners, return to the proposer to submit, and follow its saved synthetic outcome. One owner is not enough.',
    );
  const active = state.proposals.find((item) =>
    ['awaiting_quorum', 'ready', 'pending', 'unknown'].includes(item.state),
  );
  if (active && active.id !== proposal?.id)
    return {
      id: `${state.actor}:select-active:${active.id}`,
      title: 'Return to the Active Review',
      instruction:
        'Select the highlighted saved record before reviewing its next step.',
      actionTarget: `vault-proposal-${active.id}`,
      points: [
        {
          target: `vault-proposal-${active.id}`,
          title: 'Continue the Existing Operation',
          body: 'This record is still active or unresolved. Select it to inspect its exact state; an older confirmed record cannot stand in for this operation.',
        },
      ],
    };
  const id = `${state.actor}:${proposal?.id ?? 'new'}:${proposal?.simulatedApprovals.length ?? 0}`;
  if (journey.actor)
    return handoffTour(
      `${id}:handoff:${journey.actor}:${proposal?.state}`,
      journey.title,
      journey.description,
    );
  if (!proposal)
    return {
      id: `${id}:prepare`,
      title: 'Prepare a Vault Transfer',
      instruction:
        'Check the approved counterparty and exact amount, then choose Prepare Proposal.',
      actionTarget: '#amount',
      points: [
        {
          target: 'vault-authority',
          title: 'Two of Three Independent Owners',
          body: 'This synthetic Safe is preconfigured and funded. A proposer’s staff permission does not replace an owner signature.',
        },
        {
          target: '#recipient',
          title: 'An Approved Destination',
          body: 'The destination and network are frozen with the amount. Backend policy still checks the counterparty and available vault balance.',
        },
        {
          target: '#amount',
          title: 'Freeze an Exact Amount',
          body: 'Use a decimal string with up to six places. Preparing saves an immutable proposal; it does not submit a transfer.',
        },
      ],
    };
  if (proposal.state === 'awaiting_quorum' && role === 'signer')
    return {
      id: `${id}:approve`,
      title: 'Review as an Independent Owner',
      instruction:
        'Inspect the same exact amount, destination, Safe, network and nonce, then simulate your own owner approval.',
      actionTarget: 'owner-approve',
      points: [
        {
          target: '#operation-review',
          title: 'Approve Only This Frozen Intent',
          body: 'The owner reviews the exact saved proposal. A changed nonce, owner set or expired review needs new approvals.',
        },
        {
          target: 'owner-approve',
          title: 'Each Owner Counts Once',
          body: 'This control simulates only the current owner’s review. The guide will hand off to another owner; repeating one owner never meets quorum.',
        },
      ],
    };
  if (proposal.state === 'ready')
    return {
      id: `${id}:submit`,
      title: 'Submit After Quorum',
      instruction:
        'Check the two saved approvals and exact transfer, then choose Submit Synthetic Transfer.',
      actionTarget: 'submit-operation',
      points: [
        {
          target: '#operation-review',
          title: 'Quorum Permits Submission',
          body: 'Two independent simulated approvals are saved for this intent. Quorum is not confirmed settlement.',
        },
        {
          target: 'submit-operation',
          title: 'Submit the Existing Proposal',
          body: 'The proposer submits this saved transfer. Its outcome is tracked separately; the tour never repeats submission.',
        },
      ],
    };
  if (proposal.state === 'confirmed')
    return {
      id: `${id}:confirmed`,
      title: 'Inspect the Confirmed Transfer',
      instruction:
        'Review the final saved amount and vault balance. Sign out when finished.',
      actionTarget: 'sign-out',
      complete: true,
      points: [
        {
          target: '#operation-review',
          title: 'The Saved Transfer Is Confirmed',
          body: 'This fixture outcome confirms the synthetic transfer. The tour’s own progress is not a signature or settlement result.',
        },
        {
          target: 'vault-balance',
          title: 'Check the Resulting Balance',
          body: 'Only matching confirmation changes the fixture balance. No real assets moved.',
        },
        {
          target: 'sign-out',
          title: 'Keep Role Sessions Separate',
          body: 'Finish the guide, then sign out when done. Real staff permission, independent wallet signatures and on-chain settlement need separate live acceptance.',
        },
      ],
    };
  return {
    id: `${id}:outcome:${proposal.state}`,
    title: journey.title,
    instruction: journey.description,
    actionTarget: 'journey-next',
    waiting: true,
    points: [
      {
        target: '#operation-review',
        title: 'Follow the Saved Outcome',
        body: 'Pending and unknown stay unresolved. Failed or stale reviews do not become confirmations. Refresh before preparing another operation; old approvals never transfer.',
      },
    ],
  };
}
