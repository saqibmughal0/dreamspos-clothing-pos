import React from "react";
import SalesOrdersView from "./SalesOrdersView";

const SalesList = () => {
  return (
    <SalesOrdersView
      channel="ALL"
      title="Sales List"
      subtitle="Manage All Branch Sales (POS, Manual, Online & Fulfilled Orders)"
    />
  );
};

export default SalesList;
