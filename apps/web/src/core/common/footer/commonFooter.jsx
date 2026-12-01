import React from "react";

const CommonFooter = ({ isGlobalLayout = false }) => {
  // Rendered once from the shared authenticated HeaderLayouts shell to prevent duplicate footers
  if (!isGlobalLayout) {
    return null;
  }

  return (
    <footer className="footer d-flex flex-column flex-sm-row align-items-center justify-content-between gap-2 border-top bg-white px-4 py-3">
      <p className="mb-0">
        © 2026 Blank Slate Technology Pvt. Ltd. All rights reserved.
      </p>
      <p className="mb-0">
        Designed &amp; Developed by{" "}
        <a
          href="https://blankslatetechnology.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary fw-medium"
        >
          Blank Slate Technology
        </a>
      </p>
    </footer>
  );
};

export default CommonFooter;
