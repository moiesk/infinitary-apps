import type { PanelProps, PanelTaskBoard } from "@firstmate/contracts";
import { useEffect, useState } from "react";

/**
 * The open-work fixture (tests/e2e/share-from-app.spec.ts): every task's title beside a swatch, red for
 * one marked private and green for any other, so a picture's pixels say whose tasks it was drawn from.
 */
export default function Panel({ reads }: PanelProps) {
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  useEffect(() => reads.subscribe("tasks.board", setBoard), [reads]);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
      {board?.tasks.map(({ id, title }) => (
        <div key={id} style={{ display: "flex", gap: "var(--space-2)", color: "var(--fg-1)" }}>
          <span
            style={{
              flex: "none",
              width: 16,
              height: 16,
              background: title.startsWith("Private") ? "#ff0000" : "#00ff00",
            }}
          />
          <span>{title}</span>
        </div>
      ))}
    </div>
  );
}
