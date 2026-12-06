import { ImageResponse } from "next/og";
import { TAGLINE, TAGLINE_LINES } from "@/lib/site";

export const alt = `CosmosQL: ${TAGLINE}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const paper = "#f2f0e9";
const ink = "#151513";
const mutedInk = "#4d4b45";
const rule = "rgba(21, 21, 19, 0.26)";
const signal = "#e0441a";

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: "72px 80px",
        backgroundColor: paper,
        color: ink,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <svg width="44" height="44" viewBox="0 0 19 19" aria-hidden="true">
          <path
            d="M.5.5h18v18H.5zM6.5.5v18M12.5.5v18M.5 6.5h18M.5 12.5h18"
            fill="none"
            stroke={ink}
          />
          <rect x="13" y="7" width="5" height="5" fill={signal} />
        </svg>
        <div
          style={{ fontSize: 40, fontWeight: 600, letterSpacing: "-0.02em" }}
        >
          cosmosql
        </div>
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          fontSize: 78,
          lineHeight: 1.04,
        }}
      >
        {TAGLINE_LINES.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          paddingTop: 28,
          borderTop: `2px solid ${rule}`,
          fontSize: 28,
          color: mutedInk,
        }}
      >
        <div>npm install cosmosql</div>
        <div>cosmosql.dev</div>
      </div>
    </div>,
    size,
  );
}
