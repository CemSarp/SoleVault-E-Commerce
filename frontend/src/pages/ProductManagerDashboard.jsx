import { useState } from "react";
import { Boxes, MessageSquare, Tags, Truck } from "lucide-react";

import RoleDashboardLayout from "../components/RoleDashboardLayout";
import CategoryManagementTab from "../components/manager/CategoryManagementTab";
import DeliveryManagementTab from "../components/manager/DeliveryManagementTab";
import ProductManagementTab from "../components/manager/ProductManagementTab";
import ReviewModerationTab from "../components/manager/ReviewModerationTab";
import { useAuth } from "../lib/auth";

const TABS = [
  { id: "products", label: "Products & stock", icon: Boxes },
  { id: "categories", label: "Categories & brands", icon: Tags },
  { id: "deliveries", label: "Deliveries", icon: Truck },
  { id: "reviews", label: "Review moderation", icon: MessageSquare },
];

function ProductManagerDashboard({ cartCount = 0 }) {
  const { token } = useAuth();
  const [activeTab, setActiveTab] = useState("products");

  return (
    <RoleDashboardLayout
      title="Catalog console"
      subtitle="Manage sneaker inventory, categories, deliveries, and customer reviews"
      tabs={TABS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      cartCount={cartCount}
    >
      {activeTab === "products" ? <ProductManagementTab accessToken={token} /> : null}
      {activeTab === "categories" ? <CategoryManagementTab accessToken={token} /> : null}
      {activeTab === "deliveries" ? <DeliveryManagementTab accessToken={token} /> : null}
      {activeTab === "reviews" ? <ReviewModerationTab accessToken={token} /> : null}
    </RoleDashboardLayout>
  );
}

export default ProductManagerDashboard;
