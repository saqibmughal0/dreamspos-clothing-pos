import React from "react";
import SalesOrdersView from "../SalesOrdersView";

const OnlineOrder = () => {
  return (
    <SalesOrdersView
      channel="ONLINE"
      title="Online Orders"
      subtitle="Manage Your Online Sales"
    />
  );
};

export default OnlineOrder;
