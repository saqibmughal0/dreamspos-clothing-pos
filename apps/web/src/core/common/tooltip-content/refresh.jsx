import React from "react";
import { Link } from "react-router-dom";
import { Tooltip } from "antd";

const RefreshIcon = ({ onClick, loading = false }) => {
  return (
    <li>
      <Tooltip title="Refresh">
        <Link
          to="#"
          onClick={(e) => {
            e.preventDefault();
            if (onClick) onClick(e);
          }}
          aria-label="Refresh"
        >
          <i className={`ti ti-refresh ${loading ? "ti-spin" : ""}`}></i>
        </Link>
      </Tooltip>
    </li>
  );
};

export default RefreshIcon;