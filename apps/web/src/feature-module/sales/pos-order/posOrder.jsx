import React from "react";
import SalesOrdersView from "../SalesOrdersView";

const PosOrder = () => {
  return (
    <SalesOrdersView
      channel="POS"
      title="POS Orders"
      subtitle="Manage Your POS Sales"
    />
  );
};

export default PosOrder;
