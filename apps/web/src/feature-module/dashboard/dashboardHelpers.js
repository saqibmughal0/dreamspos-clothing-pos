export const EMPTY_OVERVIEW = {
    period: '1Y',
    kpis: {
        totalSales: 0,
        totalSalesReturns: 0,
        totalPurchases: 0,
        totalExpenses: 0,
        profit: 0,
        invoiceDue: 0,
        paymentReturns: 0,
        changes: {
            salesPct: 0,
            salesReturnPct: 0,
            purchasePct: 0,
            expensePct: 0,
            profitPct: 0,
            invoiceDuePct: 0,
            paymentReturnPct: 0,
        },
    },
    salesAndPurchaseChart: {
        categories: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
        sales: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        purchase: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        totalSales: 0,
        totalPurchase: 0,
    },
    overallInfo: { suppliersCount: 0, customersCount: 0, ordersCount: 0 },
    customersOverview: { firstTimeCount: 0, returnCount: 0, firstTimePct: 0, returnPct: 0 },
    topSellingProducts: [],
    lowStockProducts: [],
    lowStockTotalCount: 0,
    recentSales: [],
    salesStatistics: {
        categories: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
        revenue: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        expenses: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        totalRevenue: 0,
        totalExpenses: 0,
        revenueChangePct: 0,
        expensesChangePct: 0,
    },
    recentTransactions: { all: [], sales: [], purchase: [], expenses: [] },
    topCustomers: [],
    topCategories: [],
    catalogSummary: { totalCategoriesCount: 0, totalProductsCount: 0 },
    orderHeatmap: [
        { name: '8 Am', data: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => ({ x, y: 0 })) },
        { name: '10 Am', data: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => ({ x, y: 0 })) },
        { name: '12 Pm', data: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => ({ x, y: 0 })) },
        { name: '2 Pm', data: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => ({ x, y: 0 })) },
        { name: '4 Pm', data: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => ({ x, y: 0 })) },
        { name: '6 Pm', data: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => ({ x, y: 0 })) },
        { name: '8 Pm', data: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => ({ x, y: 0 })) },
    ],
};

export function normalizeOverview(raw) {
    if (!raw || typeof raw !== 'object') {
        return EMPTY_OVERVIEW;
    }
    const rawKpis = raw.kpis && typeof raw.kpis === 'object' ? raw.kpis : {};
    const rawChanges = rawKpis.changes && typeof rawKpis.changes === 'object' ? rawKpis.changes : {};
    const rawSpChart = raw.salesAndPurchaseChart && typeof raw.salesAndPurchaseChart === 'object' ? raw.salesAndPurchaseChart : {};
    const rawOverall = raw.overallInfo && typeof raw.overallInfo === 'object' ? raw.overallInfo : {};
    const rawCust = raw.customersOverview && typeof raw.customersOverview === 'object' ? raw.customersOverview : {};
    const rawStats = raw.salesStatistics && typeof raw.salesStatistics === 'object' ? raw.salesStatistics : {};
    const rawTx = raw.recentTransactions && typeof raw.recentTransactions === 'object' && !Array.isArray(raw.recentTransactions)
        ? raw.recentTransactions
        : {};
    const rawCatalog = raw.catalogSummary && typeof raw.catalogSummary === 'object' ? raw.catalogSummary : {};

    return {
        ...EMPTY_OVERVIEW,
        ...raw,
        kpis: {
            ...EMPTY_OVERVIEW.kpis,
            ...rawKpis,
            changes: {
                ...EMPTY_OVERVIEW.kpis.changes,
                ...rawChanges,
            },
        },
        salesAndPurchaseChart: {
            ...EMPTY_OVERVIEW.salesAndPurchaseChart,
            ...rawSpChart,
            categories: Array.isArray(rawSpChart.categories) ? rawSpChart.categories : EMPTY_OVERVIEW.salesAndPurchaseChart.categories,
            sales: Array.isArray(rawSpChart.sales) ? rawSpChart.sales : EMPTY_OVERVIEW.salesAndPurchaseChart.sales,
            purchase: Array.isArray(rawSpChart.purchase) ? rawSpChart.purchase : EMPTY_OVERVIEW.salesAndPurchaseChart.purchase,
        },
        overallInfo: {
            ...EMPTY_OVERVIEW.overallInfo,
            ...rawOverall,
        },
        customersOverview: {
            ...EMPTY_OVERVIEW.customersOverview,
            ...rawCust,
        },
        topSellingProducts: Array.isArray(raw.topSellingProducts) ? raw.topSellingProducts : [],
        lowStockProducts: Array.isArray(raw.lowStockProducts) ? raw.lowStockProducts : [],
        lowStockTotalCount: Number(raw.lowStockTotalCount || 0),
        recentSales: Array.isArray(raw.recentSales) ? raw.recentSales : [],
        salesStatistics: {
            ...EMPTY_OVERVIEW.salesStatistics,
            ...rawStats,
            categories: Array.isArray(rawStats.categories) ? rawStats.categories : EMPTY_OVERVIEW.salesStatistics.categories,
            revenue: Array.isArray(rawStats.revenue) ? rawStats.revenue : EMPTY_OVERVIEW.salesStatistics.revenue,
            expenses: Array.isArray(rawStats.expenses) ? rawStats.expenses : EMPTY_OVERVIEW.salesStatistics.expenses,
        },
        recentTransactions: {
            all: Array.isArray(rawTx.all) ? rawTx.all : [],
            sales: Array.isArray(rawTx.sales) ? rawTx.sales : [],
            purchase: Array.isArray(rawTx.purchase) ? rawTx.purchase : [],
            expenses: Array.isArray(rawTx.expenses) ? rawTx.expenses : [],
        },
        topCustomers: Array.isArray(raw.topCustomers) ? raw.topCustomers : [],
        topCategories: Array.isArray(raw.topCategories) ? raw.topCategories : [],
        catalogSummary: {
            ...EMPTY_OVERVIEW.catalogSummary,
            ...rawCatalog,
        },
        orderHeatmap: Array.isArray(raw.orderHeatmap) && raw.orderHeatmap.length > 0
            ? raw.orderHeatmap
            : EMPTY_OVERVIEW.orderHeatmap,
    };
}

export const EMPTY_INVENTORY_OVERVIEW = {
    roleScope: 'INVENTORY',
    locationScoped: false,
    authorizedLocationsCount: 0,
    inventoryKpis: {
        totalProducts: 0,
        totalCategories: 0,
        currentStock: 0,
        reservedStock: 0,
        availableStock: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        inTransitStock: 0,
        damagedStock: 0,
        pendingReceivingCount: 0,
    },
    lowStockProducts: [],
    lowStockTotalCount: 0,
    stockByLocation: [],
    recentStockMovements: [],
};

export function normalizeInventoryOverview(raw) {
    if (!raw || typeof raw !== 'object') {
        return EMPTY_INVENTORY_OVERVIEW;
    }
    const rawKpis = raw.inventoryKpis && typeof raw.inventoryKpis === 'object' ? raw.inventoryKpis : {};
    return {
        roleScope: 'INVENTORY',
        locationScoped: Boolean(raw.locationScoped),
        authorizedLocationsCount: Number(raw.authorizedLocationsCount || 0),
        inventoryKpis: {
            totalProducts: Number(rawKpis.totalProducts || 0),
            totalCategories: Number(rawKpis.totalCategories || 0),
            currentStock: Number(rawKpis.currentStock || 0),
            reservedStock: Number(rawKpis.reservedStock || 0),
            availableStock: Number(rawKpis.availableStock || 0),
            lowStockCount: Number(rawKpis.lowStockCount || 0),
            outOfStockCount: Number(rawKpis.outOfStockCount || 0),
            inTransitStock: Number(rawKpis.inTransitStock || 0),
            damagedStock: Number(rawKpis.damagedStock || 0),
            pendingReceivingCount: Number(rawKpis.pendingReceivingCount || 0),
        },
        lowStockProducts: Array.isArray(raw.lowStockProducts) ? raw.lowStockProducts : [],
        lowStockTotalCount: Number(raw.lowStockTotalCount ?? rawKpis.lowStockCount ?? 0),
        stockByLocation: Array.isArray(raw.stockByLocation) ? raw.stockByLocation : [],
        recentStockMovements: Array.isArray(raw.recentStockMovements) ? raw.recentStockMovements : [],
    };
}
