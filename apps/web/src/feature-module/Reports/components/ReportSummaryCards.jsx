import React from "react";

/**
 * Shared summary KPI cards grid for all Reports module pages.
 * Uses explicit component-level typography to avoid theme utility collisions
 * (e.g. `.fs-6` in the template SCSS is 6px !important).
 */
const ReportSummaryCards = ({ cards = [], loading = false }) => {
  if (!Array.isArray(cards) || cards.length === 0) return null;

  const colClass =
    cards.length === 3
      ? "col-xl-4 col-lg-4 col-md-6 col-sm-6 col-12"
      : "col-xl-3 col-lg-4 col-md-6 col-sm-6 col-12";

  return (
    <div className="row g-3 mb-3">
      {cards.map((card) => (
        <div className={colClass} key={card.label}>
          <div
            className="card h-100 border shadow-sm mb-0"
            style={{
              minHeight: "100px",
              borderRadius: "8px",
              borderLeft: `4px solid ${card.color || "#0E1B42"}`,
              backgroundColor: "#ffffff",
            }}
          >
            <div
              className="card-body d-flex flex-column justify-content-between"
              style={{
                padding: "18px 20px",
                gap: "8px",
              }}
            >
              <div
                style={{
                  fontSize: "14px",
                  fontWeight: 500,
                  lineHeight: 1.35,
                  color: "#64748B",
                }}
              >
                {card.label}
              </div>
              <div
                style={{
                  fontSize: "24px",
                  fontWeight: 700,
                  lineHeight: 1.3,
                  color: "#0E1B42",
                  overflowWrap: "anywhere",
                  wordBreak: "break-word",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {loading ? "..." : card.value}
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

export default ReportSummaryCards;
