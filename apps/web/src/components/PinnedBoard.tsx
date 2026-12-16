import { MAX_PINNED_RECEIPTS, type PinnedReceiptItem } from "../pinned.js";
import { Receipt } from "./Receipt.js";

interface PinnedBoardProps {
  readonly items: readonly PinnedReceiptItem[];
  readonly onRemove: (pinId: string) => void;
}

export function PinnedBoard({ items, onRemove }: PinnedBoardProps) {
  if (items.length === 0) return null;

  return (
    <section className="pinned-board" aria-label="Pinned receipts" data-testid="pinned-board">
      <div className="pinned-board-header">
        <p className="card-label" style={{ margin: 0 }}>
          Pinned Evidence ({items.length}/{MAX_PINNED_RECEIPTS})
        </p>
      </div>
      <div className="pinned-list">
        {items.map((item) => (
          <div key={item.pinId} className="pinned-item" data-testid="pinned-receipt">
            <Receipt
              claim={item.claim}
              verification={item.verification}
              {...(item.currentHeadline ? { currentHeadline: item.currentHeadline } : {})}
              {...(item.cashierLabel ? { cashierLabel: item.cashierLabel } : {})}
              compact
              actionSlot={
                <button
                  type="button"
                  className="btn"
                  onClick={() => onRemove(item.pinId)}
                  aria-label={`Remove pinned receipt ${item.claim.title}`}
                >
                  Remove
                </button>
              }
            />
          </div>
        ))}
      </div>
    </section>
  );
}
