import { useState } from "react";
import { BarChart3, FileText, Percent, RotateCcw } from "lucide-react";

import RoleDashboardLayout from "../components/RoleDashboardLayout";
import InvoiceManagementTab from "../components/sales/InvoiceManagementTab";
import PricingDiscountsTab from "../components/sales/PricingDiscountsTab";
import ReturnRequestsTab from "../components/sales/ReturnRequestsTab";
import RevenueProfitTab from "../components/sales/RevenueProfitTab";
import { useAuth } from "../lib/auth";

const TABS = [
  { id: "pricing", label: "Pricing & discounts", icon: Percent },
  { id: "invoices", label: "Invoices", icon: FileText },
  { id: "revenue", label: "Revenue & profit", icon: BarChart3 },
  { id: "returns", label: "Returns & refunds", icon: RotateCcw },
];

function SalesManagerDashboard({ cartCount = 0 }) {
  const { token } = useAuth();
  const [activeTab, setActiveTab] = useState("pricing");

  return (
    <RoleDashboardLayout
      title="Sales console"
      subtitle="Control retail pricing, campaigns, PDF invoices, analytics, and return approvals"
      tabs={TABS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      cartCount={cartCount}
    >
      {activeTab === "pricing" ? <PricingDiscountsTab accessToken={token} /> : null}
      {activeTab === "invoices" ? <InvoiceManagementTab accessToken={token} /> : null}
      {activeTab === "revenue" ? <RevenueProfitTab accessToken={token} /> : null}
      {activeTab === "returns" ? <ReturnRequestsTab accessToken={token} /> : null}
    </RoleDashboardLayout>
  );
}

export default SalesManagerDashboard;
