/**
 * shoPPilot IMS - Main Controller
 * Preserved from original index.html with Supabase Compatibility
 */
import './app.js';
import JsBarcode from 'jsbarcode';
import { jsPDF } from 'jspdf';
import { initGoogleScriptRunBridge } from './supabaseService.js';
initGoogleScriptRunBridge();
window.JsBarcode = JsBarcode;
window.jsPDF = jsPDF;

const SCRIPT_URL = window.location.pathname;
let CURRENT_USER = (window.BackendService && window.BackendService.getCurrentUser()) || {
    User_ID: 'U0001',
    Name: 'Admin Operator',
    Role: 'Admin'
};

let activePage = 'dashboard';
let salesChart = null, categoryChart = null;
let recentSalesData = [];
let allExpenses = [];
let multiPurchItems = []; 
let customConfirmCallback = null;
let currentReturnInvoiceData = null;
let qsHoldTimer = null;
let qsHoldInterval = null;
let filteredCustomers = [];

let whMergedChartInstances = [];
let whCategoryBarChartInstance = null;
let allWhTotalChartInstance = null;
let currentCashInHand = 0;
let masterBankList = [];
let masterExpenseCategoryList = [];
let allDepositsList = [];
let depPage = 1;
const depRowsPerPage = 10;
let currentQpMatches = [];

// DATA CACHES & MAPS
let productMap = {}, categoryMap = {}, brandMap = {}, customerMap = {}, supplierMap = {}, latestCostMap = {};
let allProducts = [], filteredProducts = [], allPurchases = [], allLedger = [], filteredLedger = [];
let allCustomers = [], allSuppliers = [], warehouseList = [], whStockData = [];
let quickCart = [], quickProducts = [], lastQsSaleSnapshot = null;
let qp_cart = [], qp_master_products = [], qp_lastData = null;
let posCart = [], posAvailableBatches = [];
window.posCart = posCart;
let trf_availableBatches = [];
let inboundPurchaseItems = [];
let purchasesHistoryFilter = '';

// PAGINATION STATES
const rowsPerPage = 10;
let prodPage = 1, purchPage = 1, invPage = 1, custPage = 1;

// COMPANY BRANDING DYNAMIC SYNC
window.applyCompanyNameUI = function(name) {
    const companyName = (name && String(name).trim()) || 'shoPPilot';

    // 1. Sidebar header
    const sidebarLogo = document.getElementById('sidebarLogoText');
    if (sidebarLogo) {
        sidebarLogo.textContent = companyName;
        sidebarLogo.title = companyName;
    }

    // 2. Login page name
    const authTitle = document.getElementById('authCompanyTitle');
    if (authTitle) {
        authTitle.textContent = companyName;
    }

    // 3. Settings form input (if not actively being typed by user)
    const compInput = document.querySelector('#systemSettingsForm input[name="COMPANY_NAME"]');
    if (compInput && document.activeElement !== compInput) {
        compInput.value = companyName;
    }

    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('SP_COMPANY_NAME', companyName);
        }
    } catch (e) {}
};

window.loadSystemConfig = function() {
    google.script.run
        .withSuccessHandler(settings => {
            if (!settings) return;
            const companyName = settings.COMPANY_NAME || 'shoPPilot';
            window.applyCompanyNameUI(companyName);

            const form = document.getElementById('systemSettingsForm');
            if (form) {
                if (form.elements['COMPANY_NAME'] && document.activeElement !== form.elements['COMPANY_NAME']) {
                    form.elements['COMPANY_NAME'].value = companyName;
                }
                if (form.elements['CURRENCY_SYMBOL'] && settings.CURRENCY_SYMBOL && document.activeElement !== form.elements['CURRENCY_SYMBOL']) {
                    form.elements['CURRENCY_SYMBOL'].value = settings.CURRENCY_SYMBOL;
                }
                if (form.elements['OPENING_CASH_BALANCE'] && settings.OPENING_CASH_BALANCE !== undefined && document.activeElement !== form.elements['OPENING_CASH_BALANCE']) {
                    form.elements['OPENING_CASH_BALANCE'].value = settings.OPENING_CASH_BALANCE;
                }
            }
        })
        .getSettings();
};

// Live preview when typing Company Name in settings
document.addEventListener('input', (e) => {
    if (e.target && e.target.name === 'COMPANY_NAME' && e.target.closest('#systemSettingsForm')) {
        const val = e.target.value.trim();
        const sidebarLogo = document.getElementById('sidebarLogoText');
        if (sidebarLogo) {
            sidebarLogo.textContent = val || 'shoPPilot';
        }
        const authTitle = document.getElementById('authCompanyTitle');
        if (authTitle) {
            authTitle.textContent = val || 'shoPPilot';
        }
    }
});

// Initialize on DOM Ready
document.addEventListener('DOMContentLoaded', () => {
    try {
        const cachedName = localStorage.getItem('SP_COMPANY_NAME');
        if (cachedName) window.applyCompanyNameUI(cachedName);
    } catch (e) {}
    window.loadSystemConfig();

    CURRENT_USER = (window.BackendService && window.BackendService.getCurrentUser()) || { User_ID: '', Name: '', Role: '' };
    if (!CURRENT_USER.User_ID) {
        if (window.checkAppAuthState) window.checkAppAuthState();
        return;
    }
    if (window.checkAppAuthState) window.checkAppAuthState();
    initCharts();
    loadGlobalMetadata();
    const targetPage = window.__pendingAppView || activePage;
    window.__pendingAppView = null;
    switchAppView(targetPage);

    document.addEventListener('click', (e) => {
        const dd = document.getElementById('purch_search_dropdown');
        const inp = document.getElementById('purch_search_input');
        if (dd && dd.style.display !== 'none') {
            if (!dd.contains(e.target) && e.target !== inp) {
                dd.style.display = 'none';
            }
        }
    });
});

// VIEW SWITCHING
function switchAppView(viewName) {
    if (window.closePosBarcodeScanner && viewName !== 'sales') window.closePosBarcodeScanner();
    activePage = viewName;
    document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active-view'));
    document.querySelectorAll('.nav-link').forEach(lnk => lnk.classList.remove('active'));

    const targetSection = document.getElementById('view_' + viewName);
    if (targetSection) targetSection.classList.add('active-view');

    document.querySelectorAll(`.nav-link`).forEach(lnk => {
        if (lnk.getAttribute('onclick')?.includes(`'${viewName}'`)) lnk.classList.add('active');
    });

    if (window.innerWidth <= 992) {
        const sb = document.getElementById('sidebar');
        if (sb && sb.classList.contains('mobile-open')) toggleMobileMenu();
    }

    if (viewName === 'dashboard') loadDashboardData();
    else if (viewName === 'warehouse_info') loadWarehouseInfoData();
    else if (viewName === 'inventory') loadInventoryData();
    else if (viewName === 'products') loadProductsData();
    else if (viewName === 'sales') initPosView();
    else if (viewName === 'returns') initSalesReturnsView();
    else if (viewName === 'purchases') loadPurchasesData();
    else if (viewName === 'purchase_returns') initPurchaseReturnsView();
    else if (viewName === 'customers') loadCustomerData();
    else if (viewName === 'suppliers') loadSupplierData();
    else if (viewName === 'reports') initReportsView();
    else if (viewName === 'settings') {
        refreshMasterLists();
        window.loadSystemConfig();
    }
    else if (viewName === 'data_management') {
        if (window.initDataManagementView) window.initDataManagementView();
    }
    else if (viewName === 'users') loadUsersData();
    else if (viewName === 'deposits') loadDepositsView();

    if (window.applyRolePermissions) window.applyRolePermissions();
    setTimeout(() => { if (window.applyRolePermissions) window.applyRolePermissions(); }, 60);
    setTimeout(() => { if (window.applyRolePermissions) window.applyRolePermissions(); }, 250);
}
window.switchAppView = switchAppView;
window._realSwitchAppView = switchAppView;

window.loadGlobalMetadata = function() {
    if (typeof window.loadSystemConfig === 'function') window.loadSystemConfig();
    if (typeof window.updateLiveCashSummary === 'function') window.updateLiveCashSummary();
    google.script.run.withSuccessHandler(data => {
        warehouseList = data || [];
        const qpSel = document.getElementById('qp_warehouse_select');
        const qsSel = document.getElementById('qs_warehouse');
        const pWhSel = document.getElementById('p_warehouse');
        const pPurchWhSel = document.getElementById('p_purch_warehouse');

        const opts = (data || []).map(w => {
            const isInactive = w.Status === 'Inactive' || w.status === 'Inactive';
            const name = w.Warehouse_Name || w.warehouse_name;
            const id = w.Warehouse_ID || w.warehouse_id;
            return `<option value="${id}">${name}${isInactive ? ' (Inactive)' : ''}</option>`;
        }).join('');
        if (qpSel) qpSel.innerHTML = opts;
        if (qsSel) qsSel.innerHTML = opts;
        if (pWhSel) pWhSel.innerHTML = opts;
        if (pPurchWhSel) pPurchWhSel.innerHTML = opts;
    }).getWarehouses();

    google.script.run.withSuccessHandler(data => {
        (data || []).forEach(c => categoryMap[c.Category_ID || c.category_id] = c.Category_Name || c.category_name);
        const pCat = document.getElementById('p_category');
        if (pCat) pCat.innerHTML = '<option value="">Select Category</option>' + (data || []).map(c => {
            const isInactive = c.Status === 'Inactive' || c.status === 'Inactive';
            const name = c.Category_Name || c.category_name;
            const id = c.Category_ID || c.category_id;
            return `<option value="${id}">${name}${isInactive ? ' (Inactive)' : ''}</option>`;
        }).join('');
        const invCat = document.getElementById('invFilterCategory');
        if (invCat) invCat.innerHTML = '<option value="">All Categories</option>' + (data || []).map(c => {
            const isInactive = c.Status === 'Inactive' || c.status === 'Inactive';
            const name = c.Category_Name || c.category_name;
            const id = c.Category_ID || c.category_id;
            return `<option value="${id}">${name}${isInactive ? ' (Inactive)' : ''}</option>`;
        }).join('');
        const prodCat = document.getElementById('productFilterCategory');
        if (prodCat) prodCat.innerHTML = '<option value="">All Categories</option>' + (data || []).map(c => {
            const isInactive = c.Status === 'Inactive' || c.status === 'Inactive';
            const name = c.Category_Name || c.category_name;
            const id = c.Category_ID || c.category_id;
            return `<option value="${id}">${name}${isInactive ? ' (Inactive)' : ''}</option>`;
        }).join('');
        const payCat = document.getElementById('pay_category');
        if (payCat) payCat.innerHTML = '<option value="">All / General</option>' + (data || []).map(c => {
            const name = c.Category_Name || c.category_name;
            return `<option value="${name}">${name}</option>`;
        }).join('');
    }).getData('Categories');

    google.script.run.withSuccessHandler(data => {
        const payBank = document.getElementById('pay_bank_name');
        if (payBank) {
            payBank.innerHTML = '<option value="">-- Select Bank (Optional) --</option>' + 
                (data || []).map(b => {
                    const isInactive = b.Status === 'Inactive' || b.status === 'Inactive';
                    const name = b.Bank_Name || b.bank_name;
                    return `<option value="${name}">${name}${isInactive ? ' (Inactive)' : ''}</option>`;
                }).join('');
        }
    }).getData('Settings_Banks');

    google.script.run.withSuccessHandler(data => {
        (data || []).forEach(b => brandMap[b.Brand_ID || b.brand_id] = b.Brand_Name || b.brand_name);
        const pBrand = document.getElementById('p_brand');
        if (pBrand) pBrand.innerHTML = '<option value="">Select Brand</option>' + (data || []).map(b => {
            const isInactive = b.Status === 'Inactive' || b.status === 'Inactive';
            const name = b.Brand_Name || b.brand_name;
            const id = b.Brand_ID || b.brand_id;
            return `<option value="${id}">${name}${isInactive ? ' (Inactive)' : ''}</option>`;
        }).join('');
        const invBrand = document.getElementById('invFilterBrand');
        if (invBrand) invBrand.innerHTML = '<option value="">All Brands</option>' + (data || []).map(b => {
            const isInactive = b.Status === 'Inactive' || b.status === 'Inactive';
            const name = b.Brand_Name || b.brand_name;
            const id = b.Brand_ID || b.brand_id;
            return `<option value="${id}">${name}${isInactive ? ' (Inactive)' : ''}</option>`;
        }).join('');
        const prodBrand = document.getElementById('productFilterBrand');
        if (prodBrand) prodBrand.innerHTML = '<option value="">All Brands</option>' + (data || []).map(b => {
            const isInactive = b.Status === 'Inactive' || b.status === 'Inactive';
            const name = b.Brand_Name || b.brand_name;
            const id = b.Brand_ID || b.brand_id;
            return `<option value="${id}">${name}${isInactive ? ' (Inactive)' : ''}</option>`;
        }).join('');
    }).getData('Brands');

    google.script.run.withSuccessHandler(data => {
        (data || []).forEach(p => productMap[p.Product_ID] = p);
    }).getData('Products');

    google.script.run.withSuccessHandler(data => {
        (data || []).forEach(c => customerMap[c.Customer_ID] = c.Customer_Name);
    }).getData('Customers');

    google.script.run.withSuccessHandler(data => {
        (data || []).forEach(s => supplierMap[s.Supplier_ID] = s.Supplier_Name);
        const pPurchSupp = document.getElementById('p_purch_supplier');
        if (pPurchSupp) {
            pPurchSupp.innerHTML = '<option value="">Select Supplier</option>' + 
                (data || []).map(s => `<option value="${s.Supplier_ID}">${s.Supplier_Name}</option>`).join('');
        }
        const qpSupp = document.getElementById('qp_supplier_select');
        if (qpSupp) {
            qpSupp.innerHTML = '<option value="">Select Supplier</option>' + 
                (data || []).map(s => `<option value="${s.Supplier_ID}">${s.Supplier_Name}</option>`).join('');
        }
    }).getData('Suppliers');
};

// Formatting helpers
window.formatBD = function(num, decimals = 0) {
    if (num === null || num === undefined || isNaN(Number(num))) return '0';
    const n = Number(num);
    if (decimals > 0) {
        return n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    }
    return Math.round(n).toLocaleString('en-IN');
};

window.numberToWordsCroreLakh = function(num) {
    num = Math.round(parseFloat(num) || 0);
    if (num <= 0) return "Zero";
    const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", 
                  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
    const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
    function twoDigits(n) {
        if (n < 20) return ones[n];
        const t = Math.floor(n / 10);
        const o = n % 10;
        return tens[t] + (o > 0 ? " " + ones[o] : "");
    }
    const crore = Math.floor(num / 10000000);
    const rem = num % 10000000;
    const lakh = Math.floor(rem / 100000);
    let parts = [];
    if (crore > 0) parts.push(twoDigits(crore) + " Crore");
    if (lakh > 0) parts.push(twoDigits(lakh) + " Lakh");
    if (parts.length === 0) {
        if (num >= 1000) parts.push(twoDigits(Math.floor(num / 1000)) + " Thousand");
        else parts.push(twoDigits(num));
    }
    return parts.join(" ");
};

window.formatCtnPcs = function(totalPcs, packSize) {
    totalPcs = parseFloat(totalPcs) || 0;
    packSize = parseInt(packSize) || 1;
    if (packSize <= 1) return `${totalPcs} pcs`;
    const ctn = Math.floor(totalPcs / packSize);
    const pcs = Math.round(totalPcs % packSize);
    if (ctn > 0 && pcs > 0) return `${ctn} CTN + ${pcs} pcs (${totalPcs})`;
    if (ctn > 0) return `${ctn} CTN (${totalPcs} pcs)`;
    return `${pcs} pcs`;
};

// UI helpers
window.openModal = function(idOrEl) {
    if (!idOrEl) return;
    const m = (typeof idOrEl === 'string') ? document.getElementById(idOrEl) : idOrEl;
    if (m && m.style) m.style.display = 'flex';
};

window.closeModal = function(idOrEl) {
    if (!idOrEl) return;
    const id = (typeof idOrEl === 'string') ? idOrEl : (idOrEl.id || '');
    if ((id === 'quickSaleModal' || idOrEl === document.getElementById('quickSaleModal')) && window.stopQsBarcodeScanner) {
        window.stopQsBarcodeScanner();
    }
    if ((id === 'quickSaleModal' || idOrEl === document.getElementById('quickSaleModal')) && window.closeStripScanner) {
        window.closeStripScanner();
    }
    if ((id === 'productModal' || idOrEl === document.getElementById('productModal')) && window.closeProdBarcodeScanner) {
        window.closeProdBarcodeScanner();
    }
    const m = (typeof idOrEl === 'string') ? document.getElementById(idOrEl) : idOrEl;
    if (m && m.style) m.style.display = 'none';
};

window.getStripScanProducts = function(target) {
    if (target === 'qp') {
        if (Array.isArray(qp_master_products) && qp_master_products.length) return qp_master_products;
        if (Array.isArray(allProducts) && allProducts.length) return allProducts;
        return Object.values(productMap || {});
    }
    if (Array.isArray(quickProducts) && quickProducts.length) return quickProducts;
    if (Array.isArray(allProducts) && allProducts.length) return allProducts;
    return Object.values(productMap || {});
};

window.showAlertModal = function(title, msg) {
    const t = document.getElementById('generalAlertTitle');
    if (t) t.textContent = title || '';
    const m = document.getElementById('generalAlertMsg');
    if (m) m.textContent = msg || '';
    const modal = document.getElementById('generalAlertModal');
    if (modal && modal.style) modal.style.display = 'flex';
};

window.toggleSidebar = function() {
    const sb = document.getElementById('sidebar');
    const icon = document.getElementById('toggleIcon');
    if (sb) sb.classList.toggle('collapsed');
    if (icon && sb) {
        icon.classList.toggle('fa-chevron-right', sb.classList.contains('collapsed'));
        icon.classList.toggle('fa-chevron-left', !sb.classList.contains('collapsed'));
    }
};

window.toggleMobileMenu = function() {
    const sb = document.getElementById('sidebar');
    if (sb) sb.classList.toggle('mobile-open');
};

window.openLogoutModal = function() {
    const modal = document.getElementById('logoutConfirmModal');
    if (modal && modal.style) modal.style.display = 'flex';
};

window.executeLogout = function() {
    const uInp = document.getElementById('authUserId');
    if (uInp) uInp.value = '';
    const pInp = document.getElementById('authPassword');
    if (pInp) {
        pInp.value = '';
        pInp.type = 'password';
    }
    const eyeIcon = document.getElementById('toggleAuthEyeIcon');
    if (eyeIcon) eyeIcon.className = 'far fa-eye';

    if (window.BackendService && typeof window.BackendService.logout === 'function') {
        window.BackendService.logout();
    } else {
        localStorage.removeItem('shoppilot_active_user');
        sessionStorage.removeItem('shoppilot_active_user');
    }
    window.location.reload();
};

window.handleLoginSubmit = function() {
    const uInp = document.getElementById('authUserId');
    const pInp = document.getElementById('authPassword');
    const u = uInp?.value?.trim() || '';
    const p = pInp?.value?.trim() || '';
    const btn = document.getElementById('btnSignIn');
    const err = document.getElementById('loginErrorMsg');

    if (!u || !p) return showAlertModal("Validation", "Please enter User ID and Password.");

    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Signing in...';
    err.style.display = 'none';

    google.script.run
        .withSuccessHandler(isValid => {
            if (isValid) {
                if (pInp) pInp.value = '';
                window.location.reload();
            } else {
                btn.disabled = false;
                btn.innerHTML = 'Sign In';
                if (pInp) pInp.value = '';
                err.textContent = "Invalid User ID or Password";
                err.style.display = 'block';
            }
        })
        .withFailureHandler(e => {
            btn.disabled = false;
            btn.innerHTML = 'Sign In';
            if (pInp) pInp.value = '';
            showAlertModal("System Error", e.message);
        })
        .validateLogin(u, p);
};

// Category Sales Deep-to-Light Palette & Gradients
const CATEGORY_DEEP_TO_LIGHT_PALETTE = [
    { deep: '#1e3a8a', mid: '#3b82f6', light: '#93c5fd', border: '#bfdbfe' }, // Deep Blue -> Light Sky
    { deep: '#312e81', mid: '#6366f1', light: '#a5b4fc', border: '#c7d2fe' }, // Deep Indigo -> Light Lavender
    { deep: '#4c1d95', mid: '#8b5cf6', light: '#c4b5fd', border: '#ddd6fe' }, // Deep Purple -> Light Lilac
    { deep: '#064e3b', mid: '#10b981', light: '#6ee7b7', border: '#a7f3d0' }, // Deep Emerald -> Light Mint
    { deep: '#0e7490', mid: '#06b6d4', light: '#67e8f9', border: '#a5f3fc' }, // Deep Teal -> Light Aqua
    { deep: '#78350f', mid: '#f59e0b', light: '#fde047', border: '#fef08a' }, // Deep Amber -> Light Gold
    { deep: '#831843', mid: '#ec4899', light: '#f9a8d4', border: '#fbcfe8' }, // Deep Rose -> Light Pink
    { deep: '#0c4a6e', mid: '#0284c7', light: '#7dd3fc', border: '#bae6fd' }  // Deep Cyan -> Light Ice
];

function createCategoryGradients(ctx, count) {
    if (!ctx) return CATEGORY_DEEP_TO_LIGHT_PALETTE.map(p => p.mid);
    const canvasHeight = ctx.canvas?.height || 300;
    return Array.from({ length: Math.max(count, 1) }, (_, idx) => {
        const pair = CATEGORY_DEEP_TO_LIGHT_PALETTE[idx % CATEGORY_DEEP_TO_LIGHT_PALETTE.length];
        try {
            // Vertical gradient from deep at the bottom to light at the top
            const grad = ctx.createLinearGradient(0, canvasHeight - 25, 0, 20);
            grad.addColorStop(0, pair.deep);
            grad.addColorStop(0.5, pair.mid);
            grad.addColorStop(1, pair.light);
            return grad;
        } catch (e) {
            return pair.mid;
        }
    });
}

function getCategoryBorders(count) {
    return Array.from({ length: Math.max(count, 1) }, (_, idx) => {
        return CATEGORY_DEEP_TO_LIGHT_PALETTE[idx % CATEGORY_DEEP_TO_LIGHT_PALETTE.length].border;
    });
}

// CHARTS
window.initCharts = function() {
    const noGridScales = {
        x: {
            grid: {
                display: false,
                drawBorder: false,
                drawOnChartArea: false,
                drawTicks: false
            },
            border: {
                display: false
            },
            ticks: {
                color: (typeof isDarkMode === 'function' && isDarkMode()) ? '#94a3b8' : '#64748b'
            }
        },
        y: {
            grid: {
                display: false,
                drawBorder: false,
                drawOnChartArea: false,
                drawTicks: false
            },
            border: {
                display: false
            },
            ticks: {
                color: (typeof isDarkMode === 'function' && isDarkMode()) ? '#94a3b8' : '#64748b'
            }
        }
    };

    const salesCtx = document.getElementById('salesChart')?.getContext('2d');
    if (salesCtx) {
        salesChart = new Chart(salesCtx, {
            type: 'line',
            data: { labels: [], datasets: [{ label: 'Sales', data: [], borderColor: '#4cc9f0', fill: true, tension: 0.4 }, { label: 'Purchases', data: [], borderColor: '#4361ee', fill: true, tension: 0.4 }] },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: JSON.parse(JSON.stringify(noGridScales))
            }
        });
        window.salesChart = salesChart;
        window.salesChartInstance = salesChart;
    }
    const catCtx = document.getElementById('categoryChart')?.getContext('2d');
    if (catCtx) {
        categoryChart = new Chart(catCtx, {
            type: 'bar',
            data: {
                labels: [],
                datasets: [{
                    label: 'Sales',
                    data: [],
                    backgroundColor: createCategoryGradients(catCtx, 8),
                    borderColor: getCategoryBorders(8),
                    borderWidth: 1.5,
                    borderRadius: 8,
                    borderSkipped: false
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                return ' Sales: ৳ ' + (typeof formatBD === 'function' ? formatBD(context.raw) : context.raw);
                            }
                        }
                    }
                },
                scales: JSON.parse(JSON.stringify(noGridScales))
            }
        });
        window.categoryChart = categoryChart;
    }
};

window.loadDashboardData = function() {
    google.script.run.withSuccessHandler(res => {
        if (!res.success) return;
        const d = res.data;
        const f = n => '৳ ' + formatBD(Math.abs(Math.floor(n || 0)));

        document.getElementById('todaySales').textContent = f(d.today?.sales);
        document.getElementById('todayPurchases').textContent = f(d.today?.purchases);
        document.getElementById('todayProfit').textContent = f(d.today?.profit);
        document.getElementById('todayTransactions').textContent = d.today?.transactions || 0;
        document.getElementById('monthSales').textContent = f(d.month?.sales);
        document.getElementById('monthPurchases').textContent = f(d.month?.purchases);
        document.getElementById('monthProfit').textContent = f(d.month?.profit);
        document.getElementById('monthTransactions').textContent = d.month?.transactions || 0;
        document.getElementById('totalDues').textContent = f(d.customer?.totalDues);
        document.getElementById('creditedCount').textContent = d.customer?.creditedCount || 0;

        if (d.cashSummary) {
            const dashCashEl = document.getElementById('dash_cash_in_hand');
            if (dashCashEl) dashCashEl.textContent = '৳ ' + formatBD(d.cashSummary.cashInHand || 0);
            const dashCollEl = document.getElementById('dash_total_collection');
            if (dashCollEl) dashCollEl.textContent = '৳ ' + formatBD((d.cashSummary.totalCollection !== undefined ? d.cashSummary.totalCollection : d.cashSummary.totalInflow) || 0);
        }

        const lBox = document.getElementById('lowStockListContainer');
        if (d.lowStock?.length) {
            lBox.innerHTML = d.lowStock.slice(0, 6).map(p => `
                <div class="alert-item-custom">
                    <div class="alert-item-custom-info">
                        <h4 class="alert-item-name">${escapeHtml(p.Product_Name || p.product_name || '')}</h4>
                        <p class="alert-item-qty">Qty: <span class="alert-item-qty-val">${p.Stock !== undefined ? p.Stock : p.stock}</span></p>
                    </div>
                    <button class="btn btn-primary btn-sm alert-item-btn" onclick="switchAppView('purchases')">Order</button>
                </div>`).join('');
        } else {
            lBox.innerHTML = '<div class="alert-item-custom alert-item-healthy" style="grid-column: 1 / -1;"><div class="alert-item-custom-info"><h4 class="alert-healthy-title">✅ Healthy Inventory</h4><p class="alert-healthy-desc">All items are adequately stocked</p></div></div>';
        }

        loadChartsData();
        loadTopProducts();
    }).getDashboardData();
    if (window.updateLiveCashSummary) updateLiveCashSummary();
};

window.loadChartsData = function() {
    const period = document.getElementById('chartPeriod')?.value || '7';
    google.script.run.withSuccessHandler(r => {
        if (r && r.success && salesChart) {
            salesChart.data.labels = r.data.dates;
            salesChart.data.datasets[0].data = r.data.sales;
            salesChart.data.datasets[1].data = r.data.purchases;
            salesChart.update();
        }
    }).getSalesTrend(period);

    google.script.run.withSuccessHandler(r => {
        if (r && r.success && categoryChart) {
            const catCanvas = document.getElementById('categoryChart');
            const cCtx = catCanvas?.getContext('2d');
            const count = (r.data || []).length;
            categoryChart.data.labels = r.data.map(i => i.category);
            categoryChart.data.datasets[0].data = r.data.map(i => i.total);
            if (cCtx && count > 0) {
                categoryChart.data.datasets[0].backgroundColor = createCategoryGradients(cCtx, count);
                categoryChart.data.datasets[0].borderColor = getCategoryBorders(count);
            }
            categoryChart.update();
        }
    }).getCategoryWiseSales();
};

window.loadTopProducts = function() {
    google.script.run.withSuccessHandler(prods => {
        const box = document.getElementById('topProducts');
        if (!prods?.length) return box.innerHTML = '<p class="top-prod-empty" style="grid-column: 1 / -1; text-align:center; padding: 20px;">No sales recorded</p>';
        box.innerHTML = (prods || []).slice(0, 6).map(p => `
            <div class="top-prod-card">
                <div class="top-prod-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>
                <div class="top-prod-sold">${formatBD(p.totalSold)}</div>
                <div class="top-prod-label">UNITS SOLD</div>
            </div>`).join('');
    }).getTopSellingProducts(6);
};

// PRODUCTS
window.loadProductsData = function() {
    const tbody = document.getElementById('productTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="12" class="text-center"><i class="fas fa-spinner fa-spin"></i> Loading...</td></tr>';
    google.script.run.withSuccessHandler(prods => {
        const unique = [];
        const seen = new Set();
        (prods || []).slice().reverse().forEach(p => {
            const pid = String(p.Product_ID || p.product_id || '').trim();
            if (pid && !seen.has(pid)) {
                seen.add(pid);
                unique.push(p);
            } else if (!pid) {
                unique.push(p);
            }
        });
        allProducts = unique;
        populateProductFilterDropdowns();
        handleProductSearch();
    }).getData('Products');
};

function populateProductFilterDropdowns() {
    const catSel = document.getElementById('productFilterCategory');
    const brandSel = document.getElementById('productFilterBrand');

    if (catSel && catSel.children.length <= 1) {
        const uniqueCatIds = Array.from(new Set(allProducts.map(p => p.Category_ID || p.category_id).filter(Boolean)));
        catSel.innerHTML = '<option value="">All Categories</option>' + uniqueCatIds.map(cId => {
            const name = categoryMap[cId] || cId;
            return `<option value="${escapeHtml(cId)}">${escapeHtml(name)}</option>`;
        }).join('');
    }

    if (brandSel && brandSel.children.length <= 1) {
        const uniqueBrandIds = Array.from(new Set(allProducts.map(p => p.Brand_ID || p.brand_id).filter(Boolean)));
        brandSel.innerHTML = '<option value="">All Brands</option>' + uniqueBrandIds.map(bId => {
            const name = brandMap[bId] || bId;
            return `<option value="${escapeHtml(bId)}">${escapeHtml(name)}</option>`;
        }).join('');
    }
}

window.handleProductSearch = function() {
    const q = (document.getElementById('productSearchInput')?.value || '').toLowerCase().trim();
    const cat = (document.getElementById('productFilterCategory')?.value || '').trim();
    const brand = (document.getElementById('productFilterBrand')?.value || '').trim();

    filteredProducts = allProducts.filter(p => {
        const pName = (p.Product_Name || p.product_name || '').toLowerCase();
        const pId = (p.Product_ID || p.product_id || '').toLowerCase();
        const pCat = String(p.Category_ID || p.category_id || '').trim();
        const pCatName = (categoryMap[pCat] || pCat).toLowerCase();
        const pBrand = String(p.Brand_ID || p.brand_id || '').trim();
        const pBrandName = (brandMap[pBrand] || pBrand).toLowerCase();

        const pBarcode = String(p.Barcode || p.barcode || '').toLowerCase();
        const matchesQ = !q || pName.includes(q) || pId.includes(q) || pBarcode.includes(q);
        const matchesCat = !cat || pCat === cat || pCatName === cat.toLowerCase();
        const matchesBrand = !brand || pBrand === brand || pBrandName === brand.toLowerCase();

        return matchesQ && matchesCat && matchesBrand;
    });

    prodPage = 1;
    renderProductTable();
};

window.generateProductBarcode = function() {
    const inp = document.getElementById('p_barcode');
    if (!inp) return;

    const existingVal = inp.value ? inp.value.trim() : '';
    if (existingVal) {
        const replace = confirm(`A barcode (${existingVal}) is already entered for this product.\n\nDo you want to replace it with a newly generated unique barcode?`);
        if (!replace) return;
    }

    const pIdEl = document.getElementById('p_id');
    const curCode = pIdEl ? pIdEl.value.trim().replace(/\D/g, '') : '';
    
    // Collect all existing barcodes in current catalog to guarantee zero duplication
    const existingBarcodes = new Set(
        (allProducts || [])
            .map(p => String(p.Barcode || p.barcode || '').trim())
            .filter(Boolean)
    );

    // EAN-13 Checksum calculation helper (Standard Modulo 10)
    const computeEan13CheckDigit = (first12) => {
        const digits = String(first12).split('').map(Number);
        if (digits.length !== 12) return '0';
        const sum = digits.reduce((acc, d, idx) => acc + d * (idx % 2 === 0 ? 1 : 3), 0);
        const rem = sum % 10;
        return String(rem === 0 ? 0 : 10 - rem);
    };

    let candidate = '';
    let attempts = 0;

    while (attempts < 100) {
        attempts++;
        let first12 = '';
        if (attempts === 1 && curCode) {
            // First attempt: prefix '890' + zero-padded product number + 3-digit random seed
            const paddedNum = String(curCode).slice(-6).padStart(6, '0');
            const seed = Math.floor(100 + Math.random() * 900);
            first12 = `890${paddedNum}${seed}`;
        } else {
            // Standard 12-digit base: '890' + 9 random digits
            const randPart = Math.floor(100000000 + Math.random() * 900000000);
            first12 = `890${randPart}`;
        }

        const checkDigit = computeEan13CheckDigit(first12);
        candidate = `${first12}${checkDigit}`;

        if (!existingBarcodes.has(candidate)) {
            break;
        }
    }

    inp.value = candidate;
    inp.focus();
    inp.select();

    // Visual pulse effect to indicate successful generation
    const origBorder = inp.style.borderColor;
    const origBg = inp.style.backgroundColor;
    inp.style.borderColor = '#10b981';
    inp.style.backgroundColor = '#ecfdf5';
    inp.style.transition = 'all 0.3s ease';
    setTimeout(() => {
        inp.style.borderColor = origBorder;
        inp.style.backgroundColor = origBg;
    }, 1500);

    showAlertModal(
        "Unique Barcode Generated", 
        `<div style="text-align:center; padding: 10px 0;">
            <div style="font-family: monospace; font-size: 1.35rem; font-weight: 800; color: #4361ee; background: #eef2ff; padding: 8px 16px; border-radius: 8px; display: inline-block; border: 1.5px dashed #818cf8; letter-spacing: 2px;">
                <i class="fas fa-barcode" style="margin-right: 8px;"></i>${candidate}
            </div>
            <p style="color: #64748b; font-size: 0.85rem; margin-top: 12px; margin-bottom: 0;">
                Standard 13-digit unique retail barcode generated. You can now save the product, print it on stickers, or scan it with USB / Camera scanners.
            </p>
        </div>`
    );
};

window.copyBarcode = function(code) {
    if (!code) return;
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(code).then(() => {
                showAlertModal("Copied", `Barcode <strong>${code}</strong> copied to clipboard.`);
            }).catch(() => {
                const ta = document.createElement('textarea');
                ta.value = code;
                document.body.appendChild(ta);
                ta.select();
                try { document.execCommand('copy'); showAlertModal("Copied", `Barcode <strong>${code}</strong> copied.`); } catch(e) {}
                document.body.removeChild(ta);
            });
        }
    } catch (e) {}
};

window.resetProductFilters = function() {
    const inp = document.getElementById('productSearchInput');
    if (inp) inp.value = '';
    const cat = document.getElementById('productFilterCategory');
    if (cat) cat.value = '';
    const brand = document.getElementById('productFilterBrand');
    if (brand) brand.value = '';
    handleProductSearch();
};

window.renderProductTable = function() {
    const tbody = document.getElementById('productTableBody');
    if (!filteredProducts.length) {
        tbody.innerHTML = '<tr><td colspan="12" class="text-center" style="padding: 24px; color: #64748b;">No products found matching filters.</td></tr>';
        updateProdPagination(0);
        return;
    }
    const start = (prodPage - 1) * rowsPerPage;
    const items = filteredProducts.slice(start, start + rowsPerPage);
    const isViewer = window.isViewerRole();
    tbody.innerHTML = items.map(p => {
        const pid = p.Product_ID || p.product_id || '';
        const barcode = p.Barcode || p.barcode || '';
        const pname = p.Product_Name || p.product_name || '';
        const catId = p.Category_ID || p.category_id || '';
        const brandId = p.Brand_ID || p.brand_id || '';
        const upc = p.UPC || p.upc || '1';
        const stock = parseFloat(p.Stock !== undefined ? p.Stock : p.stock) || 0;
        const uPrice = parseFloat(p.Unit_Price !== undefined ? p.Unit_Price : p.unit_price) || 0;
        const sPrice = parseFloat(p.Sale_Price !== undefined ? p.Sale_Price : p.sale_price) || 0;
        const mPrice = parseFloat(p.MRP_Price !== undefined ? p.MRP_Price : p.mrp_price) || 0;
        const status = p.Status || p.status || 'Active';

        return `
        <tr>
            <td><strong>${escapeHtml(pid)}</strong></td>
            <td>
                ${barcode ? `
                    <div style="display:inline-flex; align-items:center; gap:5px;">
                        <span style="font-family: monospace; font-size: 0.8rem; background: rgba(67,97,238,0.08); color: #4361ee; padding: 2px 7px; border-radius: 4px; font-weight: 700; border: 1px dashed rgba(67,97,238,0.3); display:inline-flex; align-items:center; gap:4px;">
                            <i class="fas fa-barcode"></i>${escapeHtml(barcode)}
                        </span>
                        <button type="button" class="btn-icon" onclick="copyBarcode('${escapeHtml(barcode)}')" title="Copy Barcode" style="width:24px; height:24px; font-size:0.75rem; color:#64748b; background:transparent; border:none; cursor:pointer;"><i class="fas fa-copy"></i></button>
                        <button type="button" class="btn-icon" onclick="openPrintBarcodeModal('${escapeHtml(pid)}')" title="Print Barcode Sticker" style="width:24px; height:24px; font-size:0.75rem; color:#4361ee; background:transparent; border:none; cursor:pointer;"><i class="fas fa-print"></i></button>
                    </div>
                ` : `
                    <div style="display:inline-flex; align-items:center; gap:6px;">
                        <span style="color:#94a3b8; font-size:0.75rem; font-style:italic;">No Barcode</span>
                        <button type="button" class="btn-icon" onclick="openPrintBarcodeModal('${escapeHtml(pid)}')" title="Print Sticker using Product Code" style="width:24px; height:24px; font-size:0.75rem; color:#4361ee; background:transparent; border:none; cursor:pointer;"><i class="fas fa-print"></i></button>
                    </div>
                `}
            </td>
            <td><strong>${escapeHtml(pname)}</strong></td>
            <td>${escapeHtml(categoryMap[catId] || catId || '-')}</td>
            <td>${escapeHtml(brandMap[brandId] || brandId || '-')}</td>
            <td>${escapeHtml(upc)}</td>
            <td style="font-weight:700; color:var(--primary);">${stock}</td>
            <td>৳${uPrice.toFixed(0)}</td>
            <td style="font-weight:700;">৳${sPrice.toFixed(0)}</td>
            <td>৳${mPrice.toFixed(0)}</td>
            <td><span class="badge ${stock <= 10 ? 'badge-low' : 'badge-ok'}">${stock <= 10 ? 'Low Stock' : status}</span></td>
            <td>
                <div style="display:inline-flex; gap:6px; align-items:center;">
                    <button type="button" class="btn-icon" onclick="openPrintBarcodeModal(this.dataset.pid)" data-pid="${escapeHtml(pid)}" title="Print Barcode Sticker" style="color: #4361ee; background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 6px; width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer;"><i class="fas fa-print"></i></button>
                    <button type="button" class="btn-prod-update" ${isViewer ? 'disabled aria-label="Permission Denied: Viewers cannot update products" title="Permission Denied: Viewers cannot update products"' : `data-pid="${escapeHtml(pid)}" onclick="editProduct(this.dataset.pid)" aria-label="Edit Product" title="Update Product"`}><i class="fas fa-edit"></i></button>
                </div>
            </td>
        </tr>`;
    }).join('');
    updateProdPagination(filteredProducts.length);
};

// =============================================================================
// BARCODE STICKER PRINTING ENGINE (VERY SMALL & COMPACT SIZES)
// =============================================================================
let currentPrintBarcodeTarget = null; // 'all' or productId

window.openPrintBarcodeModal = function(productId) {
    currentPrintBarcodeTarget = productId;
    const p = (allProducts || []).find(x => (x.Product_ID || x.product_id) === productId);
    const pName = p ? (p.Product_Name || p.product_name) : productId;

    const titleEl = document.getElementById('printBarcodeModalTitle');
    if (titleEl) {
        titleEl.innerHTML = `<i class="fas fa-barcode"></i> <span>Print Barcode Sticker: ${escapeHtml(pName)}</span>`;
    }

    const singleWrap = document.getElementById('pb_single_copies_wrap');
    const batchWrap = document.getElementById('pb_batch_options_wrap');
    if (singleWrap) singleWrap.style.display = 'flex';
    if (batchWrap) batchWrap.style.display = 'none';

    renderBarcodeStickerPreview();
    const modal = document.getElementById('printBarcodeModal');
    if (modal) modal.style.display = 'flex';
};

window.openPrintAllBarcodesModal = function() {
    currentPrintBarcodeTarget = 'all';

    const titleEl = document.getElementById('printBarcodeModalTitle');
    if (titleEl) {
        titleEl.innerHTML = `<i class="fas fa-print"></i> <span>Print All Barcodes (Catalog Batch)</span>`;
    }

    const singleWrap = document.getElementById('pb_single_copies_wrap');
    const batchWrap = document.getElementById('pb_batch_options_wrap');
    if (singleWrap) singleWrap.style.display = 'none';
    if (batchWrap) batchWrap.style.display = 'flex';

    // Populate category filter
    const catSel = document.getElementById('pb_batch_cat_filter');
    if (catSel) {
        const uniqueCatIds = Array.from(new Set((allProducts || []).map(p => p.Category_ID || p.category_id).filter(Boolean)));
        catSel.innerHTML = '<option value="">All Categories (' + (allProducts || []).length + ' products)</option>' +
            uniqueCatIds.map(cId => `<option value="${escapeHtml(cId)}">${escapeHtml(categoryMap[cId] || cId)}</option>`).join('');
    }

    renderBarcodeStickerPreview();
    const modal = document.getElementById('printBarcodeModal');
    if (modal) modal.style.display = 'flex';
};

window.setPbCopies = function(qty) {
    const inp = document.getElementById('pb_copies');
    if (inp) inp.value = qty;
    renderBarcodeStickerPreview();
};

window.generateBarcodeSvgString = function(code, format = 'CODE128', sizeKey = 'small') {
    const cleanCode = String(code || '00000000').trim();
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

    let h = 22, w = 1.0, fontSz = 8.5;
    if (sizeKey === 'micro') {
        h = 16;
        w = 0.8;
        fontSz = 7.5;
    } else if (sizeKey === 'standard') {
        h = 30;
        w = 1.25;
        fontSz = 10;
    }

    try {
        if (window.JsBarcode) {
            window.JsBarcode(svg, cleanCode, {
                format: 'CODE128',
                width: w,
                height: h,
                displayValue: true,
                fontSize: fontSz,
                font: 'monospace',
                textMargin: 0,
                margin: 0
            });
            return svg.outerHTML;
        }
    } catch (e) {
        try {
            window.JsBarcode(svg, cleanCode, {
                format: 'auto',
                width: w,
                height: h,
                displayValue: true,
                fontSize: fontSz,
                font: 'monospace',
                margin: 0
            });
            return svg.outerHTML;
        } catch (err) {}
    }
    return `<div style="font-family:monospace; font-size:${fontSz}px; font-weight:bold; letter-spacing:1px; padding:2px 0;">*${escapeHtml(cleanCode)}*</div>`;
};

window.getActiveBarcodeStickersData = function() {
    const sizeKey = document.getElementById('pb_sticker_size')?.value || 'small';
    const showPrice = document.getElementById('pb_show_price')?.checked !== false;
    const showStore = document.getElementById('pb_show_store')?.checked !== false;
    const pdfLayout = document.getElementById('pb_pdf_layout')?.value || 'a4';

    let stickers = [];

    if (currentPrintBarcodeTarget === 'all') {
        const copies = Math.max(1, parseInt(document.getElementById('pb_batch_copies')?.value) || 1);
        const catFilter = document.getElementById('pb_batch_cat_filter')?.value || '';

        const prods = (allProducts || []).filter(p => {
            if (!catFilter) return true;
            const cId = p.Category_ID || p.category_id;
            return cId === catFilter;
        });

        prods.forEach(p => {
            const pId = p.Product_ID || p.product_id || '';
            const pName = p.Product_Name || p.product_name || '';
            const barcode = p.Barcode || p.barcode || pId;
            const mrp = parseFloat(p.MRP_Price !== undefined ? p.MRP_Price : p.mrp_price) || parseFloat(p.Sale_Price !== undefined ? p.Sale_Price : p.sale_price) || 0;

            for (let i = 0; i < copies; i++) {
                stickers.push({
                    id: pId,
                    name: pName,
                    barcode: barcode,
                    mrp: mrp
                });
            }
        });
    } else {
        const p = (allProducts || []).find(x => (x.Product_ID || x.product_id) === currentPrintBarcodeTarget);
        if (p) {
            const pId = p.Product_ID || p.product_id || '';
            const pName = p.Product_Name || p.product_name || '';
            const barcode = p.Barcode || p.barcode || pId;
            const mrp = parseFloat(p.MRP_Price !== undefined ? p.MRP_Price : p.mrp_price) || parseFloat(p.Sale_Price !== undefined ? p.Sale_Price : p.sale_price) || 0;
            const copies = Math.max(1, parseInt(document.getElementById('pb_copies')?.value) || 4);

            for (let i = 0; i < copies; i++) {
                stickers.push({
                    id: pId,
                    name: pName,
                    barcode: barcode,
                    mrp: mrp
                });
            }
        }
    }

    return { stickers, sizeKey, showPrice, showStore, pdfLayout };
};

window.renderStickerToCanvas = function(item, sizeKey = 'small', showPrice = true, showStore = true) {
    let widthMm = 38, heightMm = 25;
    if (sizeKey === 'micro') {
        widthMm = 30;
        heightMm = 20;
    } else if (sizeKey === 'standard') {
        widthMm = 50;
        heightMm = 30;
    }

    const scale = 12; // 12 px/mm ≈ 305 DPI for high density vector-sharp printing
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(widthMm * scale);
    canvas.height = Math.round(heightMm * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    const w = canvas.width;
    const h = canvas.height;

    // Fill white background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Border
    ctx.strokeStyle = '#d1d5db';
    ctx.lineWidth = Math.max(1, Math.round(0.2 * scale));
    ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);

    let curY = Math.round(1.5 * scale);

    // 1. Store Header
    if (showStore) {
        ctx.fillStyle = '#475569';
        ctx.font = `bold ${Math.round(2.0 * scale)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('SHOPPILOT RETAIL', w / 2, curY);
        curY += Math.round(2.6 * scale);
    }

    // 2. Product Name
    ctx.fillStyle = '#0f172a';
    const nameFontSize = sizeKey === 'micro' ? Math.round(2.1 * scale) : Math.round(2.5 * scale);
    ctx.font = `bold ${nameFontSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    const maxTextWidth = w - Math.round(4 * scale);
    const words = String(item.name || item.id || '').trim().split(/\s+/);
    let line1 = '', line2 = '';

    for (const word of words) {
        const testLine1 = line1 ? `${line1} ${word}` : word;
        if (ctx.measureText(testLine1).width <= maxTextWidth) {
            line1 = testLine1;
        } else {
            const testLine2 = line2 ? `${line2} ${word}` : word;
            if (ctx.measureText(testLine2).width <= maxTextWidth) {
                line2 = testLine2;
            } else if (!line2) {
                line2 = word;
            }
        }
    }
    if (!line1 && words.length) line1 = words[0];

    if (line2 && ctx.measureText(line2).width > maxTextWidth) {
        while (line2.length > 3 && ctx.measureText(line2 + '…').width > maxTextWidth) {
            line2 = line2.slice(0, -1);
        }
        line2 += '…';
    }

    ctx.fillText(line1, w / 2, curY);
    curY += Math.round(nameFontSize * 1.15);

    if (line2 && sizeKey !== 'micro') {
        ctx.fillText(line2, w / 2, curY);
        curY += Math.round(nameFontSize * 1.15);
    }

    // 3. Barcode rendering via JsBarcode
    const barcodeCanvas = document.createElement('canvas');
    const barW = sizeKey === 'micro' ? 1.4 : (sizeKey === 'standard' ? 2.4 : 1.8);
    const barH = sizeKey === 'micro' ? Math.round(7 * scale) : (sizeKey === 'standard' ? Math.round(11 * scale) : Math.round(9 * scale));
    const barFontSize = sizeKey === 'micro' ? Math.round(2.0 * scale) : Math.round(2.4 * scale);

    try {
        if (window.JsBarcode) {
            window.JsBarcode(barcodeCanvas, String(item.barcode).trim(), {
                format: 'CODE128',
                width: barW,
                height: barH,
                displayValue: true,
                fontSize: barFontSize,
                font: 'monospace',
                textMargin: Math.round(0.3 * scale),
                margin: 0,
                background: '#ffffff',
                lineColor: '#000000'
            });
        }
    } catch (e) {
        try {
            if (window.JsBarcode) {
                window.JsBarcode(barcodeCanvas, String(item.barcode).trim(), {
                    format: 'auto',
                    width: barW,
                    height: barH,
                    displayValue: true,
                    fontSize: barFontSize,
                    font: 'monospace',
                    textMargin: Math.round(0.3 * scale),
                    margin: 0,
                    background: '#ffffff',
                    lineColor: '#000000'
                });
            }
        } catch (_) {}
    }

    if (barcodeCanvas.width > 0 && barcodeCanvas.height > 0) {
        let drawW = barcodeCanvas.width;
        let drawH = barcodeCanvas.height;
        const maxBcW = w - Math.round(3 * scale);
        if (drawW > maxBcW) {
            const ratio = maxBcW / drawW;
            drawW = maxBcW;
            drawH = drawH * ratio;
        }

        const bottomReserve = showPrice ? Math.round(3.5 * scale) : Math.round(1.0 * scale);
        const availableHeight = h - curY - bottomReserve;
        if (drawH > availableHeight) {
            const ratio = availableHeight / drawH;
            drawH = availableHeight;
            drawW = drawW * ratio;
        }

        const drawX = (w - drawW) / 2;
        ctx.drawImage(barcodeCanvas, drawX, curY, drawW, drawH);
        curY += drawH + Math.round(0.8 * scale);
    }

    // 4. MRP Price
    if (showPrice) {
        ctx.fillStyle = '#000000';
        const priceFontSize = sizeKey === 'micro' ? Math.round(2.4 * scale) : Math.round(2.8 * scale);
        ctx.font = `900 ${priceFontSize}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const priceStr = `MRP: ৳ ${formatBD(item.mrp)}`;
        ctx.fillText(priceStr, w / 2, h - Math.round(1.0 * scale));
    }

    return canvas;
};

window.renderBarcodeStickerPreview = function() {
    const grid = document.getElementById('pb_preview_grid');
    if (!grid) return;

    const { stickers, sizeKey, showPrice, showStore } = window.getActiveBarcodeStickersData();

    const countEl = document.getElementById('pb_sticker_count');
    if (countEl) countEl.textContent = stickers.length;

    const btnText = document.getElementById('pb_print_btn_text');
    if (btnText) btnText.textContent = `Print Directly (${stickers.length})`;

    if (!stickers.length) {
        grid.innerHTML = '<div style="padding: 30px; text-align: center; color: #64748b; width: 100%;">No products found to generate stickers.</div>';
        return;
    }

    let cardW = '144px', cardH = '95px', nameH = '18px';
    if (sizeKey === 'micro') {
        cardW = '114px';
        cardH = '76px';
        nameH = '14px';
    } else if (sizeKey === 'standard') {
        cardW = '190px';
        cardH = '114px';
        nameH = '22px';
    }

    grid.innerHTML = stickers.map(item => {
        const svgBarcode = window.generateBarcodeSvgString(item.barcode, 'CODE128', sizeKey);
        return `
            <div class="sticker-card" style="width: ${cardW}; height: ${cardH}; background: #ffffff; border: 1px dashed #cbd5e1; border-radius: 4px; padding: 4px 6px 3px 6px; display: flex; flex-direction: column; justify-content: space-between; align-items: center; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,0.08); user-select: none;">
                ${showStore ? `<div style="font-size: 7px; font-weight: 800; color: #475569; text-transform: uppercase; letter-spacing: 0.5px; line-height: 1; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">shoPPilot Retail</div>` : ''}
                <div style="font-size: 8.5px; font-weight: 700; color: #0f172a; line-height: 1.15; max-height: ${nameH}; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word;" title="${escapeHtml(item.name)}">
                    ${escapeHtml(item.name)}
                </div>
                <div style="display: flex; justify-content: center; align-items: center; width: 100%; margin: 1px 0;">
                    ${svgBarcode}
                </div>
                ${showPrice ? `<div style="font-size: 9.5px; font-weight: 900; color: #0f172a; line-height: 1;">MRP: ৳ ${formatBD(item.mrp)}</div>` : ''}
            </div>
        `;
    }).join('');
};

window.downloadBarcodeStickersPdf = async function() {
    const btn = document.getElementById('btnDownloadBarcodePdf');
    const originalHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generating PDF...';
    }

    try {
        const { stickers, sizeKey, showPrice, showStore, pdfLayout } = window.getActiveBarcodeStickersData();

        if (!stickers.length) {
            if (btn) { btn.disabled = false; btn.innerHTML = originalHtml; }
            return showAlertModal("No Stickers", "No stickers found to generate PDF.");
        }

        let labelW = 38, labelH = 25;
        if (sizeKey === 'micro') {
            labelW = 30; labelH = 20;
        } else if (sizeKey === 'standard') {
            labelW = 50; labelH = 30;
        }

        let doc;

        if (pdfLayout === 'roll') {
            // Thermal Label Roll format: Each sticker is 1 page of exact label size
            const orientation = labelW >= labelH ? 'landscape' : 'portrait';
            doc = new jsPDF({
                orientation: orientation,
                unit: 'mm',
                format: [labelW, labelH]
            });

            for (let i = 0; i < stickers.length; i++) {
                if (i > 0) {
                    doc.addPage([labelW, labelH], orientation);
                }
                const stickerCanvas = window.renderStickerToCanvas(stickers[i], sizeKey, showPrice, showStore);
                const imgData = stickerCanvas.toDataURL('image/png');
                doc.addImage(imgData, 'PNG', 0, 0, labelW, labelH);
            }
        } else {
            // A4 Grid Sheet layout (210mm x 297mm)
            const pageWidth = 210;
            const pageHeight = 297;
            const marginX = 8;
            const marginY = 10;
            const gapX = 3;
            const gapY = 3;

            const cols = Math.floor((pageWidth - 2 * marginX + gapX) / (labelW + gapX));
            const rows = Math.floor((pageHeight - 2 * marginY + gapY) / (labelH + gapY));
            const stickersPerPage = Math.max(1, cols * rows);

            doc = new jsPDF({
                orientation: 'portrait',
                unit: 'mm',
                format: 'a4'
            });

            let currentStickerInPage = 0;

            for (let i = 0; i < stickers.length; i++) {
                if (currentStickerInPage >= stickersPerPage) {
                    doc.addPage('a4', 'portrait');
                    currentStickerInPage = 0;
                }

                const col = currentStickerInPage % cols;
                const row = Math.floor(currentStickerInPage / cols);
                const x = marginX + col * (labelW + gapX);
                const y = marginY + row * (labelH + gapY);

                const stickerCanvas = window.renderStickerToCanvas(stickers[i], sizeKey, showPrice, showStore);
                const imgData = stickerCanvas.toDataURL('image/png');
                doc.addImage(imgData, 'PNG', x, y, labelW, labelH);

                currentStickerInPage++;
            }
        }

        const dateStr = new Date().toISOString().slice(0, 10);
        const fileName = currentPrintBarcodeTarget === 'all'
            ? `shoPPilot-Barcode-Catalog-${dateStr}.pdf`
            : `shoPPilot-Barcode-${currentPrintBarcodeTarget}-${dateStr}.pdf`;

        doc.save(fileName);

        showAlertModal("PDF Downloaded", `Your barcode stickers (${stickers.length} stickers) have been downloaded as <strong>${fileName}</strong>.`);
    } catch (err) {
        console.error('Error generating PDF:', err);
        showAlertModal("PDF Error", "Failed to generate PDF: " + (err?.message || err));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalHtml;
        }
    }
};

window.triggerStickerPrint = function() {
    const { stickers, sizeKey, showPrice, showStore } = window.getActiveBarcodeStickersData();

    if (!stickers.length) {
        return showAlertModal("No Stickers", "No stickers found to print.");
    }

    // Build print HTML
    const printStickersHtml = stickers.map(item => {
        const svgBarcode = window.generateBarcodeSvgString(item.barcode, 'CODE128', sizeKey);
        return `
            <div class="sticker-card">
                ${showStore ? `<div class="sticker-store">shoPPilot Retail</div>` : ''}
                <div class="sticker-name">${escapeHtml(item.name)}</div>
                <div class="sticker-barcode">${svgBarcode}</div>
                ${showPrice ? `<div class="sticker-price">MRP: ৳ ${formatBD(item.mrp)}</div>` : ''}
            </div>
        `;
    }).join('');

    window.executeStickerPrint(printStickersHtml, sizeKey);
};

window.executeStickerPrint = function(stickerHtml, sizeKey = 'small') {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    let dimCss = 'width: 38mm; height: 25mm; padding: 1mm 1.2mm 0.8mm 1.2mm;';
    if (sizeKey === 'micro') {
        dimCss = 'width: 30mm; height: 20mm; padding: 0.8mm 1mm 0.5mm 1mm;';
    } else if (sizeKey === 'standard') {
        dimCss = 'width: 50mm; height: 30mm; padding: 1.5mm 2mm 1mm 2mm;';
    }

    const doc = iframe.contentWindow?.document || iframe.contentDocument;
    if (!doc) return;

    doc.open();
    doc.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Barcode Stickers - shoPPilot</title>
            <style>
                @page {
                    size: auto;
                    margin: 3mm;
                }
                * {
                    box-sizing: border-box;
                    margin: 0;
                    padding: 0;
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
                }
                body {
                    background: #fff;
                    padding: 1mm;
                }
                .sticker-sheet {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 1.5mm;
                    align-items: flex-start;
                    justify-content: flex-start;
                }
                .sticker-card {
                    box-sizing: border-box;
                    ${dimCss}
                    border: 0.5px dashed #aaa;
                    border-radius: 1.2mm;
                    background: #fff;
                    display: flex;
                    flex-direction: column;
                    justify-content: space-between;
                    align-items: center;
                    text-align: center;
                    overflow: hidden;
                    page-break-inside: avoid;
                    break-inside: avoid;
                }
                .sticker-store {
                    font-size: 6pt;
                    font-weight: 800;
                    text-transform: uppercase;
                    color: #000;
                    line-height: 1;
                    max-width: 100%;
                    white-space: nowrap;
                    overflow: hidden;
                    letter-spacing: 0.4px;
                }
                .sticker-name {
                    font-size: 6.8pt;
                    font-weight: 700;
                    color: #000;
                    line-height: 1.1;
                    max-height: 16px;
                    overflow: hidden;
                    display: -webkit-box;
                    -webkit-line-clamp: 2;
                    -webkit-box-orient: vertical;
                    word-break: break-word;
                }
                .sticker-barcode {
                    display: flex;
                    justify-content: center;
                    align-items: center;
                    width: 100%;
                    margin: 0.2mm 0;
                }
                .sticker-barcode svg {
                    max-width: 100%;
                    height: auto;
                    display: block;
                }
                .sticker-price {
                    font-size: 7.2pt;
                    font-weight: 900;
                    color: #000;
                    line-height: 1;
                }
            </style>
        </head>
        <body>
            <div class="sticker-sheet">
                ${stickerHtml}
            </div>
            <script>
                window.onload = function() {
                    window.focus();
                    setTimeout(function() {
                        window.print();
                        setTimeout(function() {
                            if (window.frameElement && window.frameElement.parentNode) {
                                window.frameElement.parentNode.removeChild(window.frameElement);
                            }
                        }, 1000);
                    }, 350);
                };
            </script>
        </body>
        </html>
    `);
    doc.close();
};

window.updateProdPagination = function(total) {
    const start = total === 0 ? 0 : (prodPage - 1) * rowsPerPage + 1;
    const end = Math.min(prodPage * rowsPerPage, total);
    document.getElementById('prodStartRange').textContent = start;
    document.getElementById('prodEndRange').textContent = end;
    document.getElementById('prodTotalItems').textContent = total;
    document.getElementById('prodPrevBtn').disabled = prodPage === 1;
    document.getElementById('prodNextBtn').disabled = end >= total;
};

window.changeProdPage = function(dir) { prodPage += dir; renderProductTable(); };

window.toggleAuthPassword = function() {
    const inp = document.getElementById('authPassword');
    const icon = document.getElementById('toggleAuthEyeIcon');
    if (!inp) return;
    if (inp.type === 'password') {
        inp.type = 'text';
        if (icon) {
            icon.classList.remove('fa-eye');
            icon.classList.add('fa-eye-slash');
        }
    } else {
        inp.type = 'password';
        if (icon) {
            icon.classList.remove('fa-eye-slash');
            icon.classList.add('fa-eye');
        }
    }
};

window.isViewerRole = function() {
    let user = null;
    try {
        if (window.BackendService && typeof window.BackendService.getCurrentUser === 'function') {
            user = window.BackendService.getCurrentUser();
        }
    } catch (e) {}
    if (!user) {
        try {
            const raw = localStorage.getItem('currentUser');
            if (raw) user = JSON.parse(raw);
        } catch (e) {}
    }
    if (!user) user = CURRENT_USER;
    if (!user) return false;
    const role = String(user.Role || user.role || '').trim().toLowerCase();
    return role === 'viewer';
};

window.applyRolePermissions = function() {
    const isViewer = window.isViewerRole();

    // 1. Products View - Add Product Button
    const btnAddProd = document.querySelector("button[onclick*='openProductModal']");
    if (btnAddProd) {
        btnAddProd.disabled = isViewer;
        btnAddProd.title = isViewer ? "Permission Denied: Viewers cannot create new products" : "";
        btnAddProd.style.opacity = isViewer ? "0.4" : "1";
        btnAddProd.style.cursor = isViewer ? "not-allowed" : "pointer";
    }

    // 2. Customers View - Add Customer Button & POS '+' button & Edit Customer
    const btnAddCust = document.querySelector(".btn-add-customer, button[onclick*='openCustomerModal']");
    if (btnAddCust) {
        btnAddCust.disabled = isViewer;
        btnAddCust.title = isViewer ? "Permission Denied: Viewers cannot create new customers" : "";
        btnAddCust.style.opacity = isViewer ? "0.4" : "1";
        btnAddCust.style.cursor = isViewer ? "not-allowed" : "pointer";
    }
    const btnCustPlus = document.querySelector(".btn-cust-plus");
    if (btnCustPlus) {
        btnCustPlus.disabled = isViewer;
        btnCustPlus.title = isViewer ? "Permission Denied: Viewers cannot create new customers" : "";
        btnCustPlus.style.opacity = isViewer ? "0.4" : "1";
        btnCustPlus.style.cursor = isViewer ? "not-allowed" : "pointer";
    }
    document.querySelectorAll(".btn-customer-edit").forEach(btn => {
        btn.disabled = isViewer;
        if (isViewer) {
            btn.title = "Permission Denied: Viewers cannot edit customers";
            btn.style.opacity = "0.4";
            btn.style.cursor = "not-allowed";
        } else {
            btn.title = "Edit Customer";
            btn.style.opacity = "1";
            btn.style.cursor = "pointer";
        }
    });

    // 3. Suppliers View - Add Supplier Button & Edit Supplier
    const btnAddSupp = document.querySelector(".btn-add-supplier, button[onclick*='openSupplierModal']");
    if (btnAddSupp) {
        btnAddSupp.disabled = isViewer;
        btnAddSupp.title = isViewer ? "Permission Denied: Viewers cannot create new suppliers" : "";
        btnAddSupp.style.opacity = isViewer ? "0.4" : "1";
        btnAddSupp.style.cursor = isViewer ? "not-allowed" : "pointer";
    }
    document.querySelectorAll("button[onclick*='openEditSupplierModal']").forEach(btn => {
        btn.disabled = isViewer;
        if (isViewer) {
            btn.title = "Permission Denied: Viewers cannot edit suppliers";
            btn.style.opacity = "0.4";
            btn.style.cursor = "not-allowed";
        } else {
            btn.title = "Edit Supplier";
            btn.style.opacity = "1";
            btn.style.cursor = "pointer";
        }
    });

    // 4. Settings Page - Master Data Add inputs and buttons
    const settingsInputs = [
        { id: 'newCatName', btnQuery: "button[onclick*=\"addMasterItem('Categories'\"]", label: 'categories' },
        { id: 'newBrandName', btnQuery: "button[onclick*=\"addMasterItem('Brands'\"]", label: 'brands' },
        { id: 'newWhName', btnQuery: "button[onclick*=\"addMasterItem('Warehouses'\"]", label: 'warehouses' },
        { id: 'newBankName', btnQuery: "button[onclick*=\"addMasterItem('Settings_Banks'\"]", label: 'bank accounts' },
        { id: 'newExpCatName', btnQuery: "button[onclick*=\"addMasterItem('Settings_Expense_Categories'\"]", label: 'operating expense categories' },
        { id: 'newCustTypeName', btnQuery: "button[onclick*=\"addMasterItem('Settings_Customer_Types'\"]", label: 'customer types' }
    ];
    settingsInputs.forEach(item => {
        const inp = document.getElementById(item.id);
        if (inp) {
            inp.disabled = isViewer;
            if (isViewer) {
                if (!inp.getAttribute('data-orig-placeholder')) inp.setAttribute('data-orig-placeholder', inp.placeholder || '');
                inp.placeholder = "Read-only for Viewers";
                inp.style.cursor = "not-allowed";
                inp.style.opacity = "0.6";
            } else if (inp.getAttribute('data-orig-placeholder')) {
                inp.placeholder = inp.getAttribute('data-orig-placeholder');
                inp.style.cursor = "text";
                inp.style.opacity = "1";
            }
        }
        const btn = document.querySelector(item.btnQuery);
        if (btn) {
            btn.disabled = isViewer;
            btn.title = isViewer ? `Permission Denied: Viewers cannot create new ${item.label}` : "";
            btn.style.opacity = isViewer ? "0.4" : "1";
            btn.style.cursor = isViewer ? "not-allowed" : "pointer";
        }
    });

    // Master list action buttons in settings (status toggle and edit)
    document.querySelectorAll(".master-btn-status, .master-btn-edit").forEach(el => {
        el.disabled = isViewer;
        if (isViewer) {
            el.title = "Permission Denied: Viewers cannot modify master data";
            el.style.opacity = "0.35";
            el.style.cursor = "not-allowed";
        } else {
            el.style.opacity = "1";
            el.style.cursor = "pointer";
        }
    });

    // 5. Cash Book / Deposits View
    const depInputIds = ['dep_date', 'dep_type', 'dep_destination', 'dep_slip_no', 'dep_amount', 'dep_note'];
    depInputIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.disabled = isViewer;
            if (isViewer) {
                el.style.cursor = "not-allowed";
                el.style.opacity = "0.6";
            } else {
                el.style.cursor = "";
                el.style.opacity = "";
            }
        }
    });
    const btnSaveDeposit = document.querySelector("button[onclick*='submitDepositEntry']");
    if (btnSaveDeposit) {
        btnSaveDeposit.disabled = isViewer;
        btnSaveDeposit.title = isViewer ? "Permission Denied: Viewers cannot save new deposit or expense entries" : "";
        btnSaveDeposit.style.opacity = isViewer ? "0.4" : "1";
        btnSaveDeposit.style.cursor = isViewer ? "not-allowed" : "pointer";
    }
    const depositTableDeleteBtns = document.querySelectorAll("#depositsHistoryTableBody .btn-delete");
    depositTableDeleteBtns.forEach(btn => {
        btn.disabled = isViewer;
        if (isViewer) {
            btn.title = "Permission Denied: Viewers cannot delete deposit entries";
            btn.style.opacity = "0.35";
            btn.style.cursor = "not-allowed";
        } else {
            btn.style.opacity = "";
            btn.style.cursor = "pointer";
        }
    });

    // 6. Returns Views - Action buttons and inputs (Primary and Sales returns)
    const btnBatchSalesRet = document.getElementById('btnSubmitBulkSalesReturn') || document.getElementById('btnSubmitAllSalesReturns');
    if (btnBatchSalesRet) {
        btnBatchSalesRet.disabled = isViewer;
        btnBatchSalesRet.title = isViewer ? "Permission Denied: Viewers cannot take or process returns" : "";
        btnBatchSalesRet.style.opacity = isViewer ? "0.4" : "1";
        btnBatchSalesRet.style.cursor = isViewer ? "not-allowed" : "pointer";
    }
    document.querySelectorAll(".btn-sales-ret-bulk, .btn-sales-ret-action, .sales-ret-qty-input, .btn-purch-ret-action, .purch-ret-qty-input").forEach(el => {
        el.disabled = isViewer;
        if (isViewer) {
            el.title = "Permission Denied: Viewers cannot take returns";
            el.style.opacity = "0.4";
            el.style.cursor = "not-allowed";
        } else {
            el.style.opacity = "";
            el.style.cursor = "";
        }
    });
};

window.setProdDefaultUnit = function(mode) {
    const clean = (mode === 'box' || mode === 'pcs') ? mode : 'pata';
    const input = document.getElementById('p_default_unit');
    if (input) input.value = clean;
    document.querySelectorAll('#productModal .prod-unit-pill').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-unit') === clean);
    });
    if (window.updateProdPackPreview) window.updateProdPackPreview();
};

window.updateProdPackPreview = function() {
    const el = document.getElementById('prod_pack_preview');
    if (!el) return;
    const box = Math.max(1, parseInt(document.getElementById('p_upc')?.value, 10) || 1);
    const rawPata = Math.max(1, parseInt(document.getElementById('p_pata_size')?.value, 10) || 1);
    const pata = Math.min(box, rawPata);
    const unitRaw = String(document.getElementById('p_default_unit')?.value || 'pata').toLowerCase();
    const unitLabel = unitRaw === 'box' ? 'Box' : (unitRaw === 'pcs' ? 'Pcs' : 'Pata');
    let summary = `Default: ${unitLabel} · 1 Box = ${box} pcs`;
    if (box > 1 && pata > 1 && pata < box) {
        const patasPerBox = box % pata === 0 ? String(box / pata) : (box / pata).toFixed(1);
        summary = `Default: ${unitLabel} · 1 Box = ${patasPerBox} Pata = ${box} pcs (1 Pata = ${pata} pcs)`;
    } else if (rawPata > box) {
        summary = `Default: ${unitLabel} · 1 Box = ${box} pcs (Pata capped to ${box} pcs on save)`;
    }
    el.textContent = summary;
};

window.openProductModal = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot create new products.");
    }
    if (window.closeProdBarcodeScanner) window.closeProdBarcodeScanner();
    const matchInfoEl = document.getElementById('prod_barcode_match_info');
    if (matchInfoEl) matchInfoEl.innerHTML = '(Scan / Auto / Type)';
    const form = document.getElementById('productForm');
    if (form) form.reset();
    const editIdEl = document.getElementById('edit_product_id');
    if (editIdEl) editIdEl.value = '';

    // Auto-generate next suggested Product Code
    const pIdEl = document.getElementById('p_id');
    if (pIdEl) {
        pIdEl.disabled = false;
        const existingNums = (allProducts || [])
            .map(p => {
                const id = String(p.Product_ID || p.product_id || '');
                const m = id.match(/P(\d+)/i);
                return m ? parseInt(m[1], 10) : 0;
            })
            .filter(n => !isNaN(n));
        const maxNum = existingNums.length ? Math.max(...existingNums) : 0;
        const nextId = `P${String(Math.max(maxNum + 1, (allProducts || []).length + 1)).padStart(4, '0')}`;
        pIdEl.value = nextId;
    }

    const pStockEl = document.getElementById('p_stock');
    if (pStockEl) {
        pStockEl.disabled = false;
        pStockEl.value = '0';
    }

    const pBarcodeEl = document.getElementById('p_barcode');
    if (pBarcodeEl) pBarcodeEl.value = '';

    const pUpcEl = document.getElementById('p_upc');
    if (pUpcEl) pUpcEl.value = '1';
    const pPataEl = document.getElementById('p_pata_size');
    if (pPataEl) pPataEl.value = '1';
    if (window.setProdDefaultUnit) window.setProdDefaultUnit('pata');
    if (window.updateProdPackPreview) window.updateProdPackPreview();
    const pUnitEl = document.getElementById('p_unit_price');
    if (pUnitEl) pUnitEl.value = '0';
    const pSaleEl = document.getElementById('p_sale_price');
    if (pSaleEl) pSaleEl.value = '0';
    const pMrpEl = document.getElementById('p_mrp_price');
    if (pMrpEl) pMrpEl.value = '0';
    const pExpEl = document.getElementById('p_expiry');
    if (pExpEl) pExpEl.value = '';

    // Ensure category dropdown is populated
    const pCat = document.getElementById('p_category');
    if (pCat && pCat.options.length <= 1 && Object.keys(categoryMap).length > 0) {
        pCat.innerHTML = '<option value="">Select Category</option>' + 
            Object.entries(categoryMap).map(([id, name]) => `<option value="${id}">${name}</option>`).join('');
    }

    // Ensure brand dropdown is populated
    const pBrand = document.getElementById('p_brand');
    if (pBrand && pBrand.options.length <= 1 && Object.keys(brandMap).length > 0) {
        pBrand.innerHTML = '<option value="">Select Brand</option>' + 
            Object.entries(brandMap).map(([id, name]) => `<option value="${id}">${name}</option>`).join('');
    }

    // Ensure warehouse dropdown is populated
    const pWh = document.getElementById('p_warehouse');
    if (pWh && pWh.options.length === 0 && warehouseList && warehouseList.length > 0) {
        pWh.innerHTML = warehouseList.map(w => `<option value="${w.Warehouse_ID || w.warehouse_id}">${w.Warehouse_Name || w.warehouse_name}</option>`).join('');
    }

    const btnSave = document.getElementById('btnProductSubmit');
    if (btnSave) {
        btnSave.disabled = false;
        btnSave.innerHTML = '<i class="fas fa-save"></i> Save Product';
    }

    const titleEl = document.getElementById('productModalTitle');
    if (titleEl) titleEl.textContent = 'Add New Product';
    const modalEl = document.getElementById('productModal');
    if (modalEl) modalEl.style.display = 'flex';
};

window.editProduct = function(id) {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot edit products.");
    }
    if (window.closeProdBarcodeScanner) window.closeProdBarcodeScanner();
    const matchInfoEl = document.getElementById('prod_barcode_match_info');
    if (matchInfoEl) matchInfoEl.innerHTML = '(Scan / Auto / Type)';
    const p = allProducts.find(x => (x.Product_ID || x.product_id) === id);
    if (!p) return;
    const setVal = (fieldId, val) => {
        const el = document.getElementById(fieldId);
        if (el) el.value = (val !== null && val !== undefined) ? val : '';
    };
    const prodId = p.Product_ID || p.product_id;
    setVal('edit_product_id', prodId);
    setVal('p_id', prodId);
    const pIdEl = document.getElementById('p_id');
    if (pIdEl) pIdEl.disabled = true;
    setVal('p_name', p.Product_Name || p.product_name || '');
    setVal('p_barcode', p.Barcode || p.barcode || '');
    const pCat = document.getElementById('p_category');
    if (pCat && pCat.options.length <= 1 && Object.keys(categoryMap).length > 0) {
        pCat.innerHTML = '<option value="">Select Category</option>' +
            Object.entries(categoryMap).map(([cid, cname]) => `<option value="${escapeHtml(cid)}">${escapeHtml(cname)}</option>`).join('');
    }
    const pBrand = document.getElementById('p_brand');
    if (pBrand && pBrand.options.length <= 1 && Object.keys(brandMap).length > 0) {
        pBrand.innerHTML = '<option value="">Select Brand</option>' +
            Object.entries(brandMap).map(([bid, bname]) => `<option value="${escapeHtml(bid)}">${escapeHtml(bname)}</option>`).join('');
    }
    setVal('p_category', p.Category_ID || p.category_id || '');
    setVal('p_brand', p.Brand_ID || p.brand_id || '');
    const upcRaw = Math.max(1, parseInt(p.UPC || p.upc || '1', 10) || 1);
    const pataRaw = parseInt(p.Pata_Size !== undefined ? p.Pata_Size : p.pata_size, 10);
    const pataVal = (Number.isFinite(pataRaw) && pataRaw >= 1) ? Math.min(upcRaw, pataRaw) : (upcRaw >= 10 ? 10 : upcRaw);
    const unitRaw = String(p.Default_Unit || p.default_unit || 'pata').toLowerCase();
    const defaultUnit = (unitRaw === 'box' || unitRaw === 'pcs') ? unitRaw : 'pata';
    setVal('p_upc', upcRaw);
    setVal('p_pata_size', pataVal);
    if (window.setProdDefaultUnit) window.setProdDefaultUnit(defaultUnit);
    if (window.updateProdPackPreview) window.updateProdPackPreview();
    setVal('p_stock', p.Stock !== undefined ? p.Stock : p.stock || 0);
    const pStockEl = document.getElementById('p_stock');
    if (pStockEl) pStockEl.disabled = true;
    setVal('p_unit_price', p.Unit_Price !== undefined ? p.Unit_Price : p.unit_price || 0);
    setVal('p_sale_price', p.Sale_Price !== undefined ? p.Sale_Price : p.sale_price || 0);
    setVal('p_mrp_price', p.MRP_Price !== undefined ? p.MRP_Price : p.mrp_price || 0);
    setVal('p_expiry', p.Expiry_Date || p.expiry_date || '');

    const btnSave = document.getElementById('btnProductSubmit');
    if (btnSave) {
        btnSave.disabled = false;
        btnSave.innerHTML = '<i class="fas fa-save"></i> Update Product';
    }

    const titleEl = document.getElementById('productModalTitle');
    if (titleEl) titleEl.textContent = 'Edit Product';
    const modalEl = document.getElementById('productModal');
    if (modalEl) modalEl.style.display = 'flex';
};

window.deleteProduct = function(id) {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot delete products.");
    }
    const p = allProducts.find(x => (x.Product_ID || x.product_id) === id);
    const pName = p ? (p.Product_Name || p.product_name) : id;
    if (!confirm(`Are you sure you want to delete product "${pName}" (${id})?`)) return;

    google.script.run.withSuccessHandler(res => {
        if (res && res.success === false) {
            return showAlertModal("Error", res.error || "Could not delete product.");
        }
        loadProductsData();
        showAlertModal("Success", `Product "${pName}" deleted successfully.`);
    }).withFailureHandler(err => {
        showAlertModal("Error", "Failed to delete: " + (err.message || err));
    }).deleteProduct(id);
};

window.handleProductSubmit = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot create or edit products.");
    }
    const editId = document.getElementById('edit_product_id')?.value?.trim() || '';
    let code = document.getElementById('p_id')?.value?.trim() || '';
    const name = document.getElementById('p_name')?.value?.trim() || '';
    
    if (!name) {
        return showAlertModal("Validation", "Product Name is required.");
    }

    if (!code && !editId) {
        const existingNums = (allProducts || [])
            .map(p => {
                const id = String(p.Product_ID || p.product_id || '');
                const m = id.match(/P(\d+)/i);
                return m ? parseInt(m[1], 10) : 0;
            })
            .filter(n => !isNaN(n));
        const maxNum = existingNums.length ? Math.max(...existingNums) : 0;
        code = `P${String(Math.max(maxNum + 1, (allProducts || []).length + 1)).padStart(4, '0')}`;
    }

    const catVal = document.getElementById('p_category')?.value?.trim() || null;
    const brandVal = document.getElementById('p_brand')?.value?.trim() || null;
    const whVal = document.getElementById('p_warehouse')?.value?.trim() || '';
    const expiryVal = document.getElementById('p_expiry')?.value?.trim() || null;
    const stockVal = parseFloat(document.getElementById('p_stock')?.value) || 0;
    const barcodeVal = document.getElementById('p_barcode')?.value?.trim() || '';
    const upcNum = Math.max(1, parseInt(document.getElementById('p_upc')?.value, 10) || 1);
    const upcVal = String(upcNum);
    const pataNum = Math.max(1, Math.min(upcNum, parseInt(document.getElementById('p_pata_size')?.value, 10) || 1));
    const unitRaw = String(document.getElementById('p_default_unit')?.value || 'pata').toLowerCase();
    const defaultUnit = (unitRaw === 'box' || unitRaw === 'pcs') ? unitRaw : 'pata';
    const unitPrice = parseFloat(document.getElementById('p_unit_price')?.value) || 0;
    const salePrice = parseFloat(document.getElementById('p_sale_price')?.value) || 0;
    const mrpPrice = parseFloat(document.getElementById('p_mrp_price')?.value) || 0;

    const data = {
        Product_ID: editId || code,
        Product_Name: name,
        Barcode: barcodeVal,
        barcode: barcodeVal,
        Category_ID: catVal ? catVal : null,
        Brand_ID: brandVal ? brandVal : null,
        UPC: upcVal,
        Pata_Size: pataNum,
        pata_size: pataNum,
        Default_Unit: defaultUnit,
        default_unit: defaultUnit,
        Stock: stockVal,
        Warehouse_ID: whVal,
        Unit_Price: unitPrice,
        Sale_Price: salePrice,
        MRP_Price: mrpPrice,
        Expiry_Date: expiryVal ? expiryVal : null,
        Status: 'Active'
    };

    const btnSave = document.getElementById('btnProductSubmit');
    if (btnSave) {
        btnSave.disabled = true;
        btnSave.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
    }

    google.script.run
        .withSuccessHandler(res => {
            if (btnSave) {
                btnSave.disabled = false;
                btnSave.innerHTML = editId ? '<i class="fas fa-save"></i> Update Product' : '<i class="fas fa-save"></i> Save Product';
            }
            if (res && res.success === false) {
                return showAlertModal("Error", res.error || "Could not save product.");
            }
            closeModal('productModal');
            loadProductsData();
            const successMsg = editId ? "Product updated successfully!" : "Product created successfully!";
            showAlertModal("Success", res && res.warning ? `${successMsg}<br><small style="color:#64748b;">${escapeHtml(res.warning)}</small>` : successMsg);
        })
        .withFailureHandler(err => {
            if (btnSave) {
                btnSave.disabled = false;
                btnSave.innerHTML = editId ? '<i class="fas fa-save"></i> Update Product' : '<i class="fas fa-save"></i> Save Product';
            }
            showAlertModal("Error", "Failed to save product: " + (err.message || err));
        })
        .saveProduct(data);
};

// Helper to escape HTML strings safely
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

let posActiveDdIndex = -1;
let posSelectedCategory = 'ALL';

// POS VIEW - CLEAN DYNAMIC INITIALIZATION
window.initPosView = function() {
    const memoInput = document.getElementById('posMemoNo');
    if (memoInput) {
        memoInput.value = '';
    }
    const dateInput = document.getElementById('posSaleDate');
    if (dateInput) {
        dateInput.value = new Date().toISOString().split('T')[0];
    }
    const custInput = document.getElementById('posCustomerInput');
    if (custInput) {
        custInput.value = 'WALK-IN';
    }
    const discInput = document.getElementById('posInpDisc');
    if (discInput) {
        discInput.value = '0';
    }
    const discType = document.getElementById('posTypDisc');
    if (discType) {
        discType.value = 'val';
    }
    const payMode = document.getElementById('posPayMode');
    if (payMode) {
        payMode.value = 'Cash';
    }
    const searchInput = document.getElementById('posProductSearch');
    if (searchInput) {
        searchInput.value = '';
    }

    // Always start with a fresh empty cart on entering the Sales page
    posCart = [];
    window.posCart = posCart;

    renderPosCart();
    loadPosBatches();
    loadCustomersList();
    loadPosTopSellingSkus();
    loadPosRecentSales();
    if (window.updateLiveCashSummary) updateLiveCashSummary();
};

window.loadPosBatches = function(whId) {
    google.script.run.withSuccessHandler(batches => {
        posAvailableBatches = batches || [];
        
        // If dropdown is open, re-render it
        const dd = document.getElementById('posProductDropdown');
        if (dd && dd.style.display === 'block') {
            const val = document.getElementById('posProductSearch')?.value || '';
            filterPosProductDropdown(val);
        }
        if (window.renderPosTopSellingSkus && posTopSellingSkusData && posTopSellingSkusData.length) {
            renderPosTopSellingSkus();
        }
    }).getBatchesForSale(null);
};

window.openPosProductDropdown = function() {
    const dd = document.getElementById('posProductDropdown');
    if (!dd) return;
    const val = document.getElementById('posProductSearch')?.value || '';
    filterPosProductDropdown(val);
    dd.style.display = 'block';
};

window.closePosProductDropdown = function() {
    const dd = document.getElementById('posProductDropdown');
    if (dd) dd.style.display = 'none';
    posActiveDdIndex = -1;
};

window.togglePosProductDropdown = function(e) {
    if (e) {
        e.stopPropagation();
        e.preventDefault();
    }
    const dd = document.getElementById('posProductDropdown');
    if (!dd) return;
    if (dd.style.display === 'block') {
        closePosProductDropdown();
    } else {
        openPosProductDropdown();
        document.getElementById('posProductSearch')?.focus();
    }
};

// Dark floating product dropdown matching Image 1
window.filterPosProductDropdown = function(val) {
    const dd = document.getElementById('posProductDropdown');
    if (!dd) return;
    const q = (val || '').toLowerCase().trim();
    
    let matches = posAvailableBatches || [];
    if (q) {
        matches = matches.filter(b => {
            const name = (b.name || '').toLowerCase();
            const id = (b.id || '').toLowerCase();
            const batch = (b.batch || '').toLowerCase();
            const cat = (b.category || '').toLowerCase();
            const brand = (b.brand || '').toLowerCase();
            const barcode = String(b.barcode || '').toLowerCase();
            const wh = (b.warehouseName || b.warehouseId || '').toLowerCase();
            return name.includes(q) || id.includes(q) || batch.includes(q) || 
                   cat.includes(q) || brand.includes(q) || barcode.includes(q) || wh.includes(q);
        });
    }

    if (!matches.length) {
        dd.innerHTML = `
            <div class="pos-dd-empty">
                No matching products found
            </div>`;
        dd.style.display = 'block';
        return;
    }

    posActiveDdIndex = -1;
    dd.innerHTML = matches.map((b, idx) => {
        const safeBatchKey = `${b.id}|${b.batch}|${b.warehouseId}`;
        const whName = b.warehouseName || b.warehouseId || 'MouloviBazar';
        const roundedPrice = Math.round(b.price || 0);
        return `
        <div class="pos-dark-item" data-index="${idx}" onclick="selectPosProductByKey('${safeBatchKey}')">
            <div class="pos-dark-title">
                <span class="pos-dd-pname">${escapeHtml(b.name)}</span>
                <span class="pos-dd-wh">[${escapeHtml(whName)}]</span>
                <span class="pos-dd-price">৳${roundedPrice}</span>
            </div>
            <div class="pos-dark-sub">
                <span class="pos-dd-batch">Batch: ${escapeHtml(b.batch)}</span>
                <span class="pos-dd-sep">|</span>
                <span class="pos-dd-wh-sub">${escapeHtml(whName)}</span>
                <span class="pos-dd-sep">|</span>
                <span class="pos-dd-stock">Stock: ${b.stock}</span>
            </div>
        </div>`;
    }).join('');
    dd.style.display = 'block';
};

window.selectPosProductByKey = function(key) {
    const match = (posAvailableBatches || []).find(b => `${b.id}|${b.batch}|${b.warehouseId}` === key);
    if (match) addBatchToPosCart(match);
};

window.handlePosProductKeydown = function(e) {
    const dd = document.getElementById('posProductDropdown');
    const items = dd ? dd.querySelectorAll('.pos-dark-item') : [];
    
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!dd || dd.style.display !== 'block') {
            openPosProductDropdown();
            return;
        }
        if (items.length > 0) {
            posActiveDdIndex = (posActiveDdIndex + 1) % items.length;
            items.forEach((it, i) => it.classList.toggle('active', i === posActiveDdIndex));
            items[posActiveDdIndex]?.scrollIntoView({ block: 'nearest' });
        }
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (items.length > 0) {
            posActiveDdIndex = (posActiveDdIndex - 1 + items.length) % items.length;
            items.forEach((it, i) => it.classList.toggle('active', i === posActiveDdIndex));
            items[posActiveDdIndex]?.scrollIntoView({ block: 'nearest' });
        }
    } else if (e.key === 'Enter') {
        e.preventDefault();
        if (posActiveDdIndex >= 0 && items[posActiveDdIndex]) {
            items[posActiveDdIndex].click();
        } else {
            const val = e.target.value?.trim().toLowerCase();
            if (val) {
                const exact = posAvailableBatches.find(b => 
                    (b.barcode && String(b.barcode).toLowerCase() === val) ||
                    (b.id && b.id.toLowerCase() === val) ||
                    (b.name && b.name.toLowerCase() === val)
                ) || posAvailableBatches.find(b => (b.name || '').toLowerCase().includes(val));
                if (exact) {
                    addBatchToPosCart(exact);
                } else if (items.length > 0) {
                    items[0].click();
                }
            }
        }
    } else if (e.key === 'Escape') {
        closePosProductDropdown();
    }
};

// Global click-away listener for POS product dropdown
document.addEventListener('click', function(e) {
    const searchWrapper = document.querySelector('.pos-search-wrap');
    if (searchWrapper && !searchWrapper.contains(e.target)) {
        closePosProductDropdown();
    }
});

window.loadCustomersList = function() {
    google.script.run.withSuccessHandler(custs => {
        allCustomers = custs || [];
        const dl = document.getElementById('customerListOptions');
        if (dl) {
            dl.innerHTML = custs.map(c => `<option value="${c.Customer_Name}">Due: ৳${parseFloat(c.Current_Due || 0).toFixed(0)}</option>`).join('') + '<option value="WALK-IN">Walk-in Customer</option>';
        }
    }).getData('Customers');
};

window.addBatchToPosCart = function(match) {
    if (!match) return;
    const targetWh = match.warehouseId || 'W001';
    const upc = Math.max(1, parseInt(match.upc) || 1);
    const prodMeta = (allProducts || []).find(p => String(p.Product_ID || p.product_id || '').trim() === String(match.id).trim()) || productMap[match.id] || {};
    const rawPata = match.pataSize !== undefined
        ? match.pataSize
        : (prodMeta.Pata_Size !== undefined ? prodMeta.Pata_Size : prodMeta.pata_size);
    const pataSize = Math.max(1, Math.min(upc, parseInt(rawPata, 10) || (upc >= 10 ? 10 : upc)));

    const ex = posCart.find(i => i.id === match.id && i.batchNo === match.batch && i.warehouseId === targetWh);
    if (ex) {
        ex.pataSize = pataSize;
        const cur = getActiveUnitQty(ex, false);
        setActiveUnitQty(ex, cur + 1, false);
    } else {
        posCart.push({
            id: match.id,
            name: match.name,
            batchNo: match.batch,
            warehouseId: targetWh,
            warehouseName: match.warehouseName || targetWh,
            price: parseFloat(match.price) || 0,
            stock: parseFloat(match.stock) || 0,
            upc: upc,
            pataSize: pataSize,
            unitMode: 'pata',
            ctnQty: 0,
            pataQty: 1,
            pcsQty: 0,
            freeQty: 0
        });
    }
    window.posCart = posCart;
    const searchInp = document.getElementById('posProductSearch');
    if (searchInp) searchInp.value = '';
    closePosProductDropdown();
    renderPosCart();
};

function refreshPosItemRow(idx) {
    const item = posCart[idx];
    if (!item) return;
    const upc = Math.max(1, parseInt(item.upc) || 1);
    const freeQty = parseInt(item.freeQty) || 0;
    const paidPcs = computeCartPaidPcs(item, upc, false);
    const totalDeductPcs = paidPcs + freeQty;
    const deductCtn = Math.floor(totalDeductPcs / upc);
    const deductPcs = totalDeductPcs % upc;
    const price = parseFloat(item.price) || 0;
    const rowTotal = Math.round(paidPcs * price);

    const deductEl = document.getElementById(`posItemDeduct_${idx}`);
    if (deductEl) {
        deductEl.textContent = `Deducts: ${deductCtn} CTN + ${deductPcs} pcs (${totalDeductPcs})`;
    }
    const totalEl = document.getElementById(`posItemTotal_${idx}`);
    if (totalEl) {
        totalEl.textContent = `৳${rowTotal}`;
    }
    recalculatePos();
}

window.setPosUnitMode = function(idx, mode) {
    const item = posCart[idx];
    if (!item || (mode !== 'box' && mode !== 'pata' && mode !== 'pcs')) return;
    if (item.unitMode === mode) return;
    const currentQty = Math.max(1, getActiveUnitQty(item, false));
    item.unitMode = mode;
    setActiveUnitQty(item, currentQty, false);
    renderPosCart();
};

window.stepPosUnitQty = function(idx, delta) {
    const item = posCart[idx];
    if (!item) return;
    const cur = getActiveUnitQty(item, false);
    setActiveUnitQty(item, Math.max(0, cur + delta), false);
    renderPosCart();
};

window.updatePosUnitQty = function(idx, val, isTyping = false) {
    const item = posCart[idx];
    if (!item) return;
    setActiveUnitQty(item, Math.max(0, parseInt(val) || 0), false);
    if (isTyping) {
        refreshPosItemRow(idx);
    } else {
        renderPosCart();
    }
};

window.stepCtn = function(idx, delta) {
    if (!posCart[idx]) return;
    const cur = parseInt(posCart[idx].ctnQty) || 0;
    posCart[idx].ctnQty = Math.max(0, cur + delta);
    renderPosCart();
};

window.updateCtnQty = function(idx, val, isTyping = false) {
    if (!posCart[idx]) return;
    posCart[idx].ctnQty = Math.max(0, parseInt(val) || 0);
    if (isTyping) {
        refreshPosItemRow(idx);
    } else {
        renderPosCart();
    }
};

window.stepPcs = function(idx, delta) {
    if (!posCart[idx]) return;
    const cur = parseInt(posCart[idx].pcsQty) || 0;
    posCart[idx].pcsQty = Math.max(0, cur + delta);
    renderPosCart();
};

window.updatePcsQty = function(idx, val, isTyping = false) {
    if (!posCart[idx]) return;
    posCart[idx].pcsQty = Math.max(0, parseInt(val) || 0);
    if (isTyping) {
        refreshPosItemRow(idx);
    } else {
        renderPosCart();
    }
};

window.stepFree = function(idx, delta) {
    if (!posCart[idx]) return;
    const cur = parseInt(posCart[idx].freeQty) || 0;
    posCart[idx].freeQty = Math.max(0, cur + delta);
    renderPosCart();
};

window.updateFreeQty = function(idx, val, isTyping = false) {
    if (!posCart[idx]) return;
    posCart[idx].freeQty = Math.max(0, parseInt(val) || 0);
    if (isTyping) {
        refreshPosItemRow(idx);
    } else {
        renderPosCart();
    }
};

window.changeCartItemWarehouse = function(idx, newWhId) {
    if (!posCart[idx]) return;
    posCart[idx].warehouseId = newWhId;
    const whObj = (warehouseList || []).find(w => w.Warehouse_ID === newWhId);
    if (whObj) posCart[idx].warehouseName = whObj.Warehouse_Name;
    renderPosCart();
};

window.removePosCartItem = function(idx) {
    const i = parseInt(idx, 10);
    if (!isNaN(i) && i >= 0 && i < posCart.length) {
        posCart.splice(i, 1);
        window.posCart = posCart;
        renderPosCart();
    }
};
window.removeCartItem = window.removePosCartItem;
window.posCartRemoveItem = window.removePosCartItem;

// Render cart table matching Image 2
window.renderPosCart = function() {
    const tbody = document.getElementById('posCartTableBody');
    if (!tbody) return;
    if (!posCart || !posCart.length) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 40px 20px; color: #94a3b8;">
            <i class="fas fa-shopping-cart fa-2x" style="opacity: 0.3; margin-bottom: 8px; display: block;"></i>
            <div style="font-weight: 700; color: #475569;">Cart is Empty</div>
            <div style="font-size: 0.8rem; margin-top: 4px;">Click the product search box above to add items.</div>
        </td></tr>`;
        recalculatePos();
        return;
    }

    const whOptions = (warehouseList && warehouseList.length ? warehouseList : [
        { Warehouse_ID: 'W001', Warehouse_Name: 'MouloviBazar' },
        { Warehouse_ID: 'W002', Warehouse_Name: 'Begumganj 2' },
        { Warehouse_ID: 'W003', Warehouse_Name: 'Begumganj 3' },
        { Warehouse_ID: 'W004', Warehouse_Name: 'Armanitola' }
    ]);

    const labels = getCartUnitLabels();

    tbody.innerHTML = posCart.map((item, idx) => {
        const upc = Math.max(1, parseInt(item.upc) || 1);
        const pataSize = getCartItemPataSize(item, upc);
        const mode = item.unitMode || 'pata';
        const activeQty = getActiveUnitQty(item, false);
        const freeQty = parseInt(item.freeQty) || 0;
        const paidPcs = computeCartPaidPcs(item, upc, false);
        const totalDeductPcs = paidPcs + freeQty;
        const deductCtn = Math.floor(totalDeductPcs / upc);
        const deductPcs = totalDeductPcs % upc;
        const stkCtn = Math.floor((item.stock || 0) / upc);
        const price = parseFloat(item.price) || 0;
        const ctnPrice = Math.round(price * upc);
        const rowTotal = Math.round(paidPcs * price);
        const unitRate = mode === 'box' ? price * upc : (mode === 'pata' ? price * pataSize : price);
        const perUnitLabel = mode === 'box' ? labels.perBox : (mode === 'pata' ? labels.perPata : labels.perPcs);

        const whSelectHtml = `
            <select class="pos-item-wh-select" onchange="changeCartItemWarehouse(${idx}, this.value)">
                ${whOptions.map(w => `<option value="${w.Warehouse_ID}" ${w.Warehouse_ID === item.warehouseId ? 'selected' : ''}>${escapeHtml(w.Warehouse_Name)}</option>`).join('')}
            </select>`;

        return `
        <tr>
            <td>
                <div style="display: flex; gap: 12px; align-items: center;">
                    ${whSelectHtml}
                    <div>
                        <div class="pos-cart-item-name" style="font-weight: 700; color: var(--text-heading, #0f172a); font-size: 0.88rem; line-height: 1.25;">${escapeHtml(item.name)}</div>
                        <div style="color: var(--primary, #2563eb); font-weight: 600; font-size: 0.78rem; margin-top: 2px;">${escapeHtml(item.batchNo)} (1 CTN = ${upc} pcs)</div>
                        <div id="posItemDeduct_${idx}" style="color: #10b981; font-weight: 600; font-size: 0.78rem; margin-top: 1px;">Deducts: ${deductCtn} CTN + ${deductPcs} pcs (${totalDeductPcs})</div>
                    </div>
                </div>
            </td>
            <td class="pos-cart-stock-cell" style="font-weight: 600; color: var(--text-body, #334155); font-size: 0.85rem;">
                ${stkCtn} CTN (${item.stock} pcs)
            </td>
            <td>
                <div class="pos-cart-price-cell" style="font-weight: 700; color: var(--text-heading, #0f172a); font-size: 0.88rem;">৳${price.toFixed(2)}</div>
                <div class="pos-cart-ctn-price" style="color: var(--text-muted, #64748b); font-size: 0.72rem;">(৳${ctnPrice}/CTN)</div>
            </td>
            <td>
                <div class="unit-pill-stepper-row pos-qty-pill-row">
                    <div class="unit-pill-group" role="tablist" aria-label="Unit type">
                        <button type="button" class="unit-pill-btn ${mode === 'box' ? 'active' : ''}" onclick="setPosUnitMode(${idx}, 'box')">${labels.box}</button>
                        <button type="button" class="unit-pill-btn ${mode === 'pata' ? 'active' : ''}" onclick="setPosUnitMode(${idx}, 'pata')">${labels.pata}</button>
                        <button type="button" class="unit-pill-btn ${mode === 'pcs' ? 'active' : ''}" onclick="setPosUnitMode(${idx}, 'pcs')">${labels.pcs}</button>
                    </div>
                    <div class="unit-price-meta">
                        <div class="unit-price-value">৳${formatCartUnitRate(unitRate)}</div>
                        <div class="unit-price-label">${perUnitLabel}</div>
                    </div>
                    <div class="unit-circle-stepper">
                        <button type="button" class="unit-circle-btn minus" onclick="stepPosUnitQty(${idx}, -1)" aria-label="Decrease Quantity">−</button>
                        <input type="number" class="unit-circle-input" value="${activeQty}" min="0" inputmode="numeric" pattern="[0-9]*" oninput="updatePosUnitQty(${idx}, this.value, true)" onchange="renderPosCart()">
                        <button type="button" class="unit-circle-btn plus" onclick="stepPosUnitQty(${idx}, 1)" aria-label="Increase Quantity">+</button>
                    </div>
                </div>
            </td>
            <td style="text-align: center;">
                <div class="stepper-wrap stepper-green">
                    <button type="button" class="stepper-btn stepper-btn-minus" onclick="stepFree(${idx}, -1)">-</button>
                    <input type="number" class="stepper-num" value="${item.freeQty || 0}" min="0" onchange="updateFreeQty(${idx}, this.value)" oninput="updateFreeQty(${idx}, this.value, true)">
                    <button type="button" class="stepper-btn stepper-btn-plus" onclick="stepFree(${idx}, 1)">+</button>
                </div>
            </td>
            <td style="text-align: right;">
                <strong id="posItemTotal_${idx}" class="pos-cart-total-cell" style="font-size: 0.95rem; color: var(--text-heading, #0f172a);">৳${rowTotal}</strong>
            </td>
            <td style="text-align: center;">
                <button type="button" class="pos-cart-remove-btn" onclick="removePosCartItem(${idx})" title="Remove Item" style="background: none; border: none; color: #ef4444; font-size: 1.25rem; line-height: 1; cursor: pointer; padding: 4px 8px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; transition: all 0.15s ease;" onmouseover="this.style.background='rgba(239,68,68,0.1)'" onmouseout="this.style.background='none'">&times;</button>
            </td>
        </tr>`;
    }).join('');

    recalculatePos();
};

window.recalculatePos = function() {
    let sub = 0;
    posCart.forEach(item => {
        const upc = Math.max(1, parseInt(item.upc) || 1);
        const totalPcs = computeCartPaidPcs(item, upc, false);
        sub += Math.round(totalPcs * (parseFloat(item.price) || 0));
    });

    const dVal = parseFloat(document.getElementById('posInpDisc')?.value) || 0;
    const dType = document.getElementById('posTypDisc')?.value || 'val';
    const discAmount = dType === 'per' ? (sub * dVal / 100) : dVal;
    const grand = Math.max(0, sub - discAmount);

    const subEl = document.getElementById('posTxtSubtotal');
    if (subEl) subEl.textContent = '৳ ' + formatBD(sub);
    const grandEl = document.getElementById('posTxtGrandTotal');
    if (grandEl) grandEl.textContent = formatBD(grand);
};

let isPosSaleProcessing = false;

window.submitPosSale = function() {
    if (isPosSaleProcessing) {
        console.warn("Sale is currently being processed. Ignoring multiple clicks.");
        return;
    }

    if (!posCart.length) return showAlertModal("Empty Cart", "Add products to sale cart.");
    const custInputRaw = document.getElementById('posCustomerInput')?.value.trim() || 'WALK-IN';
    const isWalkIn = !custInputRaw || custInputRaw.toUpperCase() === 'WALK-IN' || custInputRaw.toLowerCase() === 'walk-in customer';
    const foundCust = !isWalkIn ? (allCustomers || []).find(c => c.Customer_Name === custInputRaw || c.Customer_ID === custInputRaw) : null;
    const custId = foundCust ? foundCust.Customer_ID : 'WALK-IN';
    const mode = document.getElementById('posPayMode')?.value || 'Cash';

    const payBtn = document.getElementById('posBtnPay');
    const origBtnHtml = payBtn ? payBtn.innerHTML : '';

    const unlockPayBtn = () => {
        isPosSaleProcessing = false;
        if (payBtn) {
            payBtn.disabled = false;
            payBtn.style.pointerEvents = 'auto';
            payBtn.style.opacity = '1';
            payBtn.style.cursor = 'pointer';
            payBtn.innerHTML = origBtnHtml || '<i class="fas fa-check-circle"></i> <span>Complete Sale</span>';
        }
    };

    // Lock button immediately to block multiple clicks
    isPosSaleProcessing = true;
    if (payBtn) {
        payBtn.disabled = true;
        payBtn.style.pointerEvents = 'none';
        payBtn.style.opacity = '0.65';
        payBtn.style.cursor = 'not-allowed';
        payBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>Processing Sale...</span>';
    }

    let sub = 0;
    const itemsPayload = posCart.map(item => {
        const upc = Math.max(1, parseInt(item.upc) || 1);
        const freeQty = parseInt(item.freeQty) || 0;
        const paidPcs = computeCartPaidPcs(item, upc, false);
        const totalDeductPcs = paidPcs + freeQty;
        const itemTotal = Math.round(paidPcs * (parseFloat(item.price) || 0));
        sub += itemTotal;
        return {
            id: item.id,
            name: item.name,
            batchNo: item.batchNo,
            warehouseId: item.warehouseId,
            price: item.price,
            qty: paidPcs,
            freeQty: freeQty,
            deductQty: totalDeductPcs
        };
    });

    const dVal = parseFloat(document.getElementById('posInpDisc')?.value) || 0;
    const dType = document.getElementById('posTypDisc')?.value || 'val';
    const discAmount = dType === 'per' ? (sub * dVal / 100) : dVal;
    const grand = Math.max(0, sub - discAmount);
    const memoNo = document.getElementById('posMemoNo')?.value.trim() || '';

    const payload = {
        memoNo,
        customerId: custId,
        date: document.getElementById('posSaleDate')?.value || new Date().toISOString().split('T')[0],
        items: itemsPayload,
        subtotal: sub,
        grandTotal: grand,
        discount: discAmount,
        paymentMode: mode,
        paidAmount: mode.includes('Credit') ? 0 : grand,
        dueAmount: mode.includes('Credit') ? grand : 0,
        clientToken: `POS-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`
    };

    google.script.run
        .withSuccessHandler(res => {
            unlockPayBtn();
            if (res && res.success) {
                showAlertModal("Sale Complete", `Invoice ${res.invoiceNo || 'INV-SUCCESS'} created successfully.`);
                posCart = [];
                window.posCart = posCart;

                // Reset discount section to 0 on completion
                const discInp = document.getElementById('posInpDisc');
                if (discInp) discInp.value = '0';
                const discTyp = document.getElementById('posTypDisc');
                if (discTyp) discTyp.value = 'val';
                const memoInp = document.getElementById('posMemoNo');
                if (memoInp) memoInp.value = '';

                renderPosCart();
                loadPosRecentSales();
                loadPosBatches();
                if (window.loadDashboardData) loadDashboardData();
                if (window.loadDepositsView) loadDepositsView();
                if (window.updateLiveCashSummary) updateLiveCashSummary();
            } else {
                showAlertModal("Sale Error", (res && res.error) || "Could not complete sale.");
            }
        })
        .withFailureHandler(err => {
            unlockPayBtn();
            showAlertModal("Connection Error", (err && err.message) ? err.message : "Failed to process sale. Please try again.");
        })
        .createBulkSale(payload);
};

let posTopSellingSkusData = [];

window.switchPosBottomTab = function(tabName) {
    const topSkusTabBtn = document.getElementById('tabBtnTopSkus');
    const recentSalesTabBtn = document.getElementById('tabBtnRecentSales');
    const topSkusContent = document.getElementById('posTopSkusContent');
    const recentSalesContent = document.getElementById('posRecentSalesContent');
    const topSkusInfo = document.getElementById('topSkusHeaderInfo');

    if (tabName === 'topSkus') {
        if (topSkusTabBtn) {
            topSkusTabBtn.classList.add('active');
        }
        if (recentSalesTabBtn) {
            recentSalesTabBtn.classList.remove('active');
        }
        if (topSkusContent) topSkusContent.style.display = 'block';
        if (recentSalesContent) recentSalesContent.style.display = 'none';
        if (topSkusInfo) topSkusInfo.style.display = 'flex';
        loadPosTopSellingSkus();
    } else {
        if (topSkusTabBtn) {
            topSkusTabBtn.classList.remove('active');
        }
        if (recentSalesTabBtn) {
            recentSalesTabBtn.classList.add('active');
        }
        if (topSkusContent) topSkusContent.style.display = 'none';
        if (recentSalesContent) recentSalesContent.style.display = 'block';
        if (topSkusInfo) topSkusInfo.style.display = 'none';
        loadPosRecentSales();
    }
};

window.loadPosTopSellingSkus = function() {
    const grid = document.getElementById('posTopSkusGrid');
    if (!grid) return;
    if (!posTopSellingSkusData || !posTopSellingSkusData.length) {
        grid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 24px; color: #64748b;"><i class="fas fa-spinner fa-spin"></i> Loading Top Selling SKUs...</div>';
    }

    google.script.run
        .withSuccessHandler(skus => {
            posTopSellingSkusData = skus || [];
            renderPosTopSellingSkus();
        })
        .withFailureHandler(err => {
            console.error("Failed to load top selling SKUs:", err);
            if (grid) grid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 20px; color: #ef4444;">Could not load top selling SKUs.</div>';
        })
        .getTopSellingProducts(12);
};

window.renderPosTopSellingSkus = function() {
    const grid = document.getElementById('posTopSkusGrid');
    if (!grid) return;
    if (!posTopSellingSkusData || !posTopSellingSkusData.length) {
        grid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 20px; color: #94a3b8;"><i class="fas fa-box-open fa-lg" style="margin-bottom: 6px; display: block;"></i> No top selling SKUs found.</div>';
        return;
    }

    grid.innerHTML = posTopSellingSkusData.map((sku) => {
        const priceFmt = formatBD(sku.price || 0);
        const upc = Math.max(1, parseInt(sku.upc) || 1);

        // Find best batch from posAvailableBatches if loaded
        let currentStock = parseFloat(sku.stock) || 0;
        let currentPrice = parseFloat(sku.price) || 0;
        let brandName = sku.brand || '';
        let pataSizeRaw = sku.pataSize;
        if (posAvailableBatches && posAvailableBatches.length) {
            const m = posAvailableBatches.find(b => String(b.id || b.product_id).trim() === String(sku.id).trim() && parseFloat(b.stock) > 0) ||
                      posAvailableBatches.find(b => String(b.id || b.product_id).trim() === String(sku.id).trim());
            if (m) {
                if (parseFloat(m.stock) > 0) currentStock = parseFloat(m.stock);
                currentPrice = parseFloat(m.price) || currentPrice;
                if (m.brand) brandName = m.brand;
                if (m.pataSize !== undefined) pataSizeRaw = m.pataSize;
            }
        }
        if (pataSizeRaw === undefined) {
            const prodMeta = (allProducts || []).find(p => String(p.Product_ID || p.product_id || '').trim() === String(sku.id).trim()) || productMap[sku.id];
            if (prodMeta) {
                pataSizeRaw = prodMeta.Pata_Size !== undefined ? prodMeta.Pata_Size : prodMeta.pata_size;
            }
        }
        const pataSize = Math.max(1, Math.min(upc, parseInt(pataSizeRaw, 10) || (upc >= 10 ? 10 : upc)));
        if (!brandName) brandName = sku.category || 'General';

        const ctnQty = Math.floor(currentStock / upc);
        const stockDisplay = ctnQty > 0 ? `${formatBD(currentStock)} pcs (${ctnQty} Ctn)` : `${formatBD(currentStock)} pcs`;
        const isOutOfStock = currentStock <= 0;
        const stockBadge = isOutOfStock
            ? `<span style="font-size: 0.68rem; font-weight: 700; color: #ef4444; background: #fee2e2; padding: 1px 6px; border-radius: 4px;">Out of Stock</span>`
            : `<span style="font-size: 0.68rem; font-weight: 600; color: #15803d; background: #dcfce7; padding: 1px 6px; border-radius: 4px;">${stockDisplay}</span>`;

        return `
            <div class="pos-top-sku-card" id="topSkuCard_${sku.id}" onclick="pickupTopSellingSku('${escapeHtml(sku.id)}', 'ctn', event)" title="Click to add 1 Carton to cart">
                <div class="pos-top-sku-title" title="${escapeHtml(sku.name)}">
                    ${escapeHtml(sku.name)}
                </div>

                <div style="display: flex; align-items: center; justify-content: space-between; font-size: 0.7rem; color: var(--text-muted, #64748b);">
                    <span class="pos-sku-brand-badge" style="background: var(--bg-card-muted, #f1f5f9); padding: 1px 6px; border-radius: 4px; font-weight: 600; color: var(--text-body, #475569);">
                        ${escapeHtml(brandName)}
                    </span>
                    ${sku.totalSold ? `<span style="color: #ea580c; font-weight: 700;"><i class="fas fa-fire"></i> ${formatBD(sku.totalSold)} Sold</span>` : ''}
                </div>

                <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 3px; border-top: 1px dashed var(--border-color, #f1f5f9);">
                    <div>
                        ${stockBadge}
                    </div>
                    <div class="pos-sku-price-text" style="text-align: right; font-size: 0.98rem; font-weight: 800; color: var(--text-heading, #0f172a); line-height: 1;">
                        ৳ ${formatBD(currentPrice)}
                    </div>
                </div>

                <div class="pos-top-sku-actions" style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px;">
                    <button type="button" class="btn-top-sku-pickup" onclick="pickupTopSellingSku('${escapeHtml(sku.id)}', 'ctn', event)" title="Add 1 Carton (UPC: ${upc})">
                        <i class="fas fa-box"></i> +1 Ctn
                    </button>
                    <button type="button" class="btn-top-sku-pickup pata" onclick="pickupTopSellingSku('${escapeHtml(sku.id)}', 'pata', event)" title="Add 1 Pata (${pataSize} pcs)">
                        <i class="fas fa-layer-group"></i> +1 Pata
                    </button>
                    <button type="button" class="btn-top-sku-pickup secondary" onclick="pickupTopSellingSku('${escapeHtml(sku.id)}', 'pcs', event)" title="Add 1 Piece">
                        <i class="fas fa-plus"></i> +1 Pc
                    </button>
                </div>
            </div>
        `;
    }).join('');
};

window.pickupTopSellingSku = function(productId, mode = 'ctn', event) {
    if (event) {
        event.stopPropagation();
    }

    const pid = String(productId).trim();
    if (!posAvailableBatches || !posAvailableBatches.length) {
        loadPosBatches();
    }

    const matches = (posAvailableBatches || []).filter(b => String(b.id || b.product_id).trim() === pid);
    
    // If batch found, use it; otherwise fallback to top sku item data
    const skuMeta = (posTopSellingSkusData || []).find(s => String(s.id).trim() === pid) || {};
    const bestBatch = matches.find(b => parseFloat(b.stock) > 0) || matches[0] || {
        id: pid,
        name: skuMeta.name || pid,
        batch: skuMeta.batch || 'BT-STOCK',
        warehouseId: skuMeta.warehouseId || 'W001',
        warehouseName: skuMeta.warehouseName || 'MouloviBazar',
        price: skuMeta.price || 0,
        stock: skuMeta.stock || 0,
        upc: skuMeta.upc || 1
    };

    const targetWh = bestBatch.warehouseId || 'W001';
    const upc = Math.max(1, parseInt(bestBatch.upc || skuMeta.upc) || 1);
    const prodMeta = (allProducts || []).find(p => String(p.Product_ID || p.product_id || '').trim() === pid) || productMap[pid] || {};
    const rawPata = bestBatch.pataSize !== undefined
        ? bestBatch.pataSize
        : (skuMeta.pataSize !== undefined ? skuMeta.pataSize : (prodMeta.Pata_Size !== undefined ? prodMeta.Pata_Size : prodMeta.pata_size));
    const pataSize = Math.max(1, Math.min(upc, parseInt(rawPata, 10) || (upc >= 10 ? 10 : upc)));

    const pickedMode = mode === 'pcs' ? 'pcs' : (mode === 'pata' ? 'pata' : 'box');
    const ex = posCart.find(i => i.id === bestBatch.id && i.batchNo === bestBatch.batch && i.warehouseId === targetWh);
    if (ex) {
        ex.pataSize = pataSize;
        if (ex.unitMode === pickedMode) {
            setActiveUnitQty(ex, getActiveUnitQty(ex, false) + 1, false);
        } else {
            ex.unitMode = pickedMode;
            setActiveUnitQty(ex, Math.max(1, getActiveUnitQty(ex, false)), false);
        }
    } else {
        posCart.push({
            id: bestBatch.id,
            name: bestBatch.name,
            batchNo: bestBatch.batch,
            warehouseId: targetWh,
            warehouseName: bestBatch.warehouseName || targetWh,
            price: parseFloat(bestBatch.price) || 0,
            stock: parseFloat(bestBatch.stock) || 0,
            upc: upc,
            pataSize: pataSize,
            unitMode: pickedMode,
            ctnQty: pickedMode === 'box' ? 1 : 0,
            pataQty: pickedMode === 'pata' ? 1 : 0,
            pcsQty: pickedMode === 'pcs' ? 1 : 0,
            freeQty: 0
        });
    }
    window.posCart = posCart;

    renderPosCart();

    // Trigger visual pulse on card
    const cardEl = document.getElementById(`topSkuCard_${pid}`);
    if (cardEl) {
        cardEl.classList.add('pos-sku-picked-animation');
        setTimeout(() => cardEl.classList.remove('pos-sku-picked-animation'), 450);
    }

    const addedLabel = mode === 'pcs' ? '+1 Pc' : (mode === 'pata' ? `+1 Pata (${pataSize} pcs)` : '+1 Ctn');
    showPosQuickToast(`✓ ${bestBatch.name.slice(0, 22)} (${addedLabel}) added!`);
};

window.showPosQuickToast = function(msg) {
    let toast = document.getElementById('posQuickToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'posQuickToast';
        toast.style.cssText = 'position: fixed; bottom: 24px; right: 24px; background: #0f172a; color: #ffffff; padding: 10px 18px; border-radius: 8px; font-size: 0.85rem; font-weight: 600; box-shadow: 0 10px 25px rgba(0,0,0,0.25); z-index: 999999; display: flex; align-items: center; gap: 8px; transition: all 0.25s ease; opacity: 0; transform: translateY(10px); pointer-events: none; border-left: 4px solid #10b981;';
        document.body.appendChild(toast);
    }
    toast.innerHTML = `<i class="fas fa-check-circle" style="color: #10b981;"></i> ${escapeHtml(msg)}`;
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
    clearTimeout(window._posToastTimer);
    window._posToastTimer = setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(10px)';
    }, 2200);
};

let posRecentSalesPage = 1;
const posRecentSalesRowsPerPage = 10;

window.renderPosRecentSalesTable = function() {
    const tbody = document.getElementById('posRecentSalesBody');
    if (!tbody) return;

    const total = (recentSalesData || []).length;
    if (!total) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-center" style="padding: 24px; color: #94a3b8;">No sales recorded yet.</td></tr>';
        updatePosRecentSalesPagination(0);
        return;
    }

    const totalPages = Math.ceil(total / posRecentSalesRowsPerPage) || 1;
    if (posRecentSalesPage > totalPages) posRecentSalesPage = totalPages;
    if (posRecentSalesPage < 1) posRecentSalesPage = 1;

    const startIdx = (posRecentSalesPage - 1) * posRecentSalesRowsPerPage;
    const pagedSales = recentSalesData.slice(startIdx, startIdx + posRecentSalesRowsPerPage);

    tbody.innerHTML = pagedSales.map(s => {
        const dateStr = s.Date ? (() => {
            const d = new Date(s.Date);
            return isNaN(d.getTime()) ? String(s.Date).split('T')[0] : `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
        })() : '9/21/2026';
        const memoText = s.Memo_No ? `<div class="rs-memo-no">Memo: ${escapeHtml(s.Memo_No)}</div>` : '';
        const custName = customerMap[s.Customer_ID] || s.Customer_Name || s.Customer_ID || 'WALK-IN';
        const returnAmt = parseFloat(s.Return_Amt || 0);
        const returnDisplay = returnAmt > 0 
            ? `<span class="rs-return-val">৳ ${formatBD(returnAmt)}</span>` 
            : `<span class="rs-return-zero">৳ 0</span>`;
        const payType = String(s.Payment_Type || 'Credit');
        const isCash = payType.toLowerCase().includes('cash');
        return `
            <tr>
                <td>
                    <strong class="rs-invoice-no">${escapeHtml(s.Invoice_No)}</strong>
                    ${memoText}
                </td>
                <td><span class="rs-date">${dateStr}</span></td>
                <td><strong class="rs-customer">${escapeHtml(custName)}</strong></td>
                <td>${returnDisplay}</td>
                <td><strong class="rs-total-amt">৳ ${formatBD(s.Net_Total || 0)}</strong></td>
                <td><span class="badge-credit-pill ${isCash ? 'is-cash' : 'is-credit'}">${escapeHtml(payType)}</span></td>
                <td style="text-align: center;">
                    <button type="button" class="btn-print-pill" onclick="printPosInvoice('${s.Invoice_No}')">
                        <i class="fas fa-print"></i> Print
                    </button>
                </td>
            </tr>`;
    }).join('');

    updatePosRecentSalesPagination(total);
};

window.updatePosRecentSalesPagination = function(total) {
    const totalPages = Math.ceil(total / posRecentSalesRowsPerPage) || 1;
    const start = total === 0 ? 0 : (posRecentSalesPage - 1) * posRecentSalesRowsPerPage + 1;
    const end = Math.min(posRecentSalesPage * posRecentSalesRowsPerPage, total);

    const startEl = document.getElementById('recentSalesStartRange');
    const endEl = document.getElementById('recentSalesEndRange');
    const totalEl = document.getElementById('recentSalesTotalItems');
    const curPageEl = document.getElementById('recentSalesCurrentPage');
    const totalPagesEl = document.getElementById('recentSalesTotalPages');
    const prevBtn = document.getElementById('recentSalesPrevBtn');
    const nextBtn = document.getElementById('recentSalesNextBtn');

    if (startEl) startEl.textContent = start;
    if (endEl) endEl.textContent = end;
    if (totalEl) totalEl.textContent = total;
    if (curPageEl) curPageEl.textContent = total === 0 ? 0 : posRecentSalesPage;
    if (totalPagesEl) totalPagesEl.textContent = totalPages;
    if (prevBtn) prevBtn.disabled = posRecentSalesPage <= 1 || total === 0;
    if (nextBtn) nextBtn.disabled = posRecentSalesPage >= totalPages || total === 0;
};

window.changePosRecentSalesPage = function(dir) {
    const total = (recentSalesData || []).length;
    const totalPages = Math.ceil(total / posRecentSalesRowsPerPage) || 1;
    const newPage = posRecentSalesPage + dir;
    if (newPage >= 1 && newPage <= totalPages) {
        posRecentSalesPage = newPage;
        renderPosRecentSalesTable();
        const salesCard = document.querySelector('.recent-sales-card');
        if (salesCard) {
            salesCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }
};

window.loadPosRecentSales = function() {
    google.script.run
        .withSuccessHandler(sales => {
            recentSalesData = sales || [];
            posRecentSalesPage = 1;
            renderPosRecentSalesTable();
        })
        .withFailureHandler(err => {
            console.error("Error loading recent sales:", err);
        })
        .getPosRecentSales();
};

window.printPosInvoice = function(invNo) {
    const existingModal = document.getElementById('invoicePrintModal');
    if (existingModal) existingModal.remove();

    const saleFallback = (recentSalesData || []).find(s => s.Invoice_No === invNo);
    const modal = document.createElement('div');
    modal.id = 'invoicePrintModal';
    modal.style.cssText = 'position: fixed; inset: 0; background: rgba(0,0,0,0.65); z-index: 1000000; display: flex; align-items: center; justify-content: center; padding: 15px;';

    modal.innerHTML = `
        <div class="invoice-modal-card">
            <div class="invoice-modal-header no-print">
                <div style="font-weight: 700; font-size: 1rem; display: flex; align-items: center; gap: 8px;">
                    <i class="fas fa-file-invoice" style="color: #60a5fa;"></i> Invoice ${escapeHtml(invNo)}
                </div>
                <button type="button" onclick="document.getElementById('invoicePrintModal').remove()" style="background: none; border: none; color: #94a3b8; font-size: 1.4rem; cursor: pointer; line-height: 1;">&times;</button>
            </div>

            <div id="invoiceModalScrollBody" class="invoice-modal-scroll">
                <div id="invoiceLoadingSpinner" style="text-align: center; padding: 60px 20px;">
                    <i class="fas fa-spinner fa-spin fa-2x" style="color: #4361ee; margin-bottom: 12px;"></i>
                    <div style="font-weight: 600; color: #64748b;">Loading invoice details...</div>
                </div>
                <div id="invoicePrintContent" class="invoice-printable-content" style="display: none;"></div>
            </div>

            <div class="invoice-modal-footer no-print">
                <span class="invoice-footer-info"><i class="fas fa-info-circle"></i> Complete itemized sales receipt</span>
                <div style="display: flex; gap: 10px;">
                    <button type="button" class="btn btn-secondary btn-sm" onclick="document.getElementById('invoicePrintModal').remove()">Close</button>
                    <button type="button" class="btn btn-primary btn-sm" onclick="window.print()" style="display: flex; align-items: center; gap: 6px; font-weight: 600;">
                        <i class="fas fa-print"></i> Print Invoice
                    </button>
                </div>
            </div>
        </div>`;
    document.body.appendChild(modal);

    // Fetch complete invoice data from backend
    google.script.run
        .withSuccessHandler(inv => {
            if (inv && inv.success) {
                renderInvoiceDetailsView(inv);
            } else {
                renderInvoiceFallbackView(saleFallback, invNo);
            }
        })
        .withFailureHandler(err => {
            console.error("Error fetching full invoice:", err);
            renderInvoiceFallbackView(saleFallback, invNo);
        })
        .getFullInvoice(invNo);
};

function renderInvoiceDetailsView(inv) {
    const loadingEl = document.getElementById('invoiceLoadingSpinner');
    const contentEl = document.getElementById('invoicePrintContent');
    if (!contentEl) return;
    if (loadingEl) loadingEl.style.display = 'none';
    contentEl.style.display = 'block';

    const dateStr = inv.date ? (() => {
        const d = new Date(inv.date);
        return isNaN(d.getTime()) ? String(inv.date).split('T')[0] : `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    })() : new Date().toLocaleDateString();

    const items = inv.items || [];
    const itemsHtml = items.map((item, idx) => {
        const freeBadge = item.freeQty > 0 
            ? `<span class="invoice-free-badge">+${item.freeQty} Free</span>`
            : '';
        const packInfo = item.ctnQty > 0 
            ? `<span class="invoice-pack-info">(${item.ctnQty} CTN${item.looseQty > 0 ? ` + ${item.looseQty} pcs` : ''})</span>`
            : '';

        return `
            <tr class="invoice-item-row">
                <td class="invoice-cell-idx">${idx + 1}</td>
                <td class="invoice-cell-desc">
                    <div class="invoice-item-name">${escapeHtml(item.productName)}</div>
                    <div class="invoice-item-meta">
                        <span>Batch: <strong>${escapeHtml(item.batchNo)}</strong></span>
                        ${freeBadge}
                    </div>
                </td>
                <td class="invoice-cell-wh">${escapeHtml(item.warehouseName)}</td>
                <td class="invoice-cell-qty">
                    <strong>${item.quantity}</strong> <span class="invoice-unit">${escapeHtml(item.unit || 'pcs')}</span>
                    ${packInfo ? `<div class="invoice-pack-line">${packInfo}</div>` : ''}
                </td>
                <td class="invoice-cell-rate">৳ ${formatBD(item.unitPrice, 2)}</td>
                <td class="invoice-cell-total">৳ ${formatBD(item.grossTotal, 2)}</td>
            </tr>`;
    }).join('');

    contentEl.innerHTML = `
        <!-- Receipt Top Header -->
        <div class="invoice-receipt-header">
            <h2 class="invoice-store-name">${escapeHtml(inv.store?.name || 'shoPPilot Store')}</h2>
            <div class="invoice-store-address">${escapeHtml(inv.store?.address || 'Habiganj, Bangladesh')} • Tel: ${escapeHtml(inv.store?.phone || '+880 1700-000000')}</div>
            <div class="invoice-receipt-badge">Official Sales Receipt & Invoice</div>
        </div>

        <!-- Metadata 2-Column Grid -->
        <div class="invoice-meta-grid">
            <div class="invoice-meta-col">
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Invoice No:</span>
                    <strong class="invoice-meta-val">${escapeHtml(inv.invoiceNo)}</strong>
                </div>
                ${inv.memoNo ? `
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Memo No:</span>
                    <strong class="invoice-meta-val">${escapeHtml(inv.memoNo)}</strong>
                </div>` : ''}
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Date:</span>
                    <span class="invoice-meta-subval">${dateStr}</span>
                </div>
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Billed By:</span>
                    <span class="invoice-meta-subval">${escapeHtml(inv.createdBy || 'Staff')}</span>
                </div>
            </div>
            <div class="invoice-meta-col">
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Customer:</span>
                    <strong class="invoice-meta-val">${escapeHtml(inv.customer?.name || 'WALK-IN')}</strong>
                </div>
                ${inv.customer?.phone ? `
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Phone:</span>
                    <span class="invoice-meta-subval">${escapeHtml(inv.customer.phone)}</span>
                </div>` : ''}
                ${inv.customer?.address ? `
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Address:</span>
                    <span class="invoice-meta-subval">${escapeHtml(inv.customer.address)}</span>
                </div>` : ''}
                <div class="invoice-meta-row" style="align-items: center;">
                    <span class="invoice-meta-label">Payment:</span>
                    <span class="badge-credit-pill">${escapeHtml(inv.paymentType)}</span>
                </div>
            </div>
        </div>

        <!-- Product Line Items Table -->
        <table class="invoice-items-table">
            <thead>
                <tr>
                    <th style="width: 35px; text-align: center;">#</th>
                    <th style="text-align: left;">Item & Details</th>
                    <th style="width: 100px; text-align: left;">Warehouse</th>
                    <th style="width: 90px; text-align: center;">Qty</th>
                    <th style="width: 90px; text-align: right;">Rate</th>
                    <th style="width: 100px; text-align: right;">Total</th>
                </tr>
            </thead>
            <tbody>
                ${itemsHtml || '<tr><td colspan="6" class="invoice-no-items" style="text-align:center; padding:20px; color:#94a3b8;">No items found</td></tr>'}
            </tbody>
        </table>

        <!-- Summary & Totals Breakdown -->
        <div class="invoice-summary-wrap">
            <div class="invoice-summary-card">
                <div class="invoice-sum-row">
                    <span>Gross Subtotal:</span>
                    <span>৳ ${formatBD(inv.summary?.totalGross || 0, 2)}</span>
                </div>
                <div class="invoice-sum-row is-discount">
                    <span>Discount:</span>
                    <span>- ৳ ${formatBD(inv.summary?.totalDiscount || 0, 2)}</span>
                </div>
                ${(inv.summary?.totalReturnAmt || 0) > 0 ? `
                <div class="invoice-sum-row is-refund">
                    <span>Sales Return / Refund:</span>
                    <span>- ৳ ${formatBD(inv.summary.totalReturnAmt, 2)}</span>
                </div>` : ''}
                <div class="invoice-sum-row is-net-total">
                    <span>Net Total:</span>
                    <span class="net-total-val">৳ ${formatBD(inv.summary?.netTotal || 0)}</span>
                </div>
                <div class="invoice-sum-row">
                    <span>Paid Amount:</span>
                    <span>৳ ${formatBD(inv.summary?.paidAmount || 0, 2)}</span>
                </div>
                <div class="invoice-sum-row ${(inv.summary?.dueAmount || 0) > 0 ? 'is-due-high' : 'is-due-ok'}">
                    <span>Due Amount:</span>
                    <span>৳ ${formatBD(inv.summary?.dueAmount || 0)}</span>
                </div>
            </div>
        </div>

        <!-- Receipt Footer Note -->
        <div class="invoice-footer-note">
            Thank you for shopping with us! Please keep this receipt for warranty and returns.
        </div>`;
}

function renderInvoiceFallbackView(sale, invNo) {
    const loadingEl = document.getElementById('invoiceLoadingSpinner');
    const contentEl = document.getElementById('invoicePrintContent');
    if (!contentEl) return;
    if (loadingEl) loadingEl.style.display = 'none';
    contentEl.style.display = 'block';

    const memo = sale ? (sale.Memo_No || '') : '';
    const date = sale ? (() => {
        const d = new Date(sale.Date);
        return isNaN(d.getTime()) ? String(sale.Date).split('T')[0] : `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    })() : new Date().toLocaleDateString();
    const cust = sale ? (customerMap[sale.Customer_ID] || sale.Customer_Name || sale.Customer_ID) : 'WALK-IN';
    const net = sale ? formatBD(sale.Net_Total || 0) : '0';
    const pay = sale ? (sale.Payment_Type || 'Credit') : 'Credit';

    contentEl.innerHTML = `
        <div class="invoice-receipt-header">
            <h2 class="invoice-store-name">shoPPilot Store</h2>
            <div class="invoice-store-address">Official Sales Receipt</div>
        </div>
        <div class="invoice-meta-grid" style="margin-bottom: 14px;">
            <div class="invoice-meta-col">
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Invoice No:</span>
                    <strong class="invoice-meta-val">${escapeHtml(invNo)}</strong>
                </div>
                ${memo ? `<div class="invoice-meta-row">
                    <span class="invoice-meta-label">Memo No:</span>
                    <strong class="invoice-meta-val">${escapeHtml(memo)}</strong>
                </div>` : ''}
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Date:</span>
                    <span class="invoice-meta-subval">${date}</span>
                </div>
            </div>
            <div class="invoice-meta-col">
                <div class="invoice-meta-row">
                    <span class="invoice-meta-label">Customer:</span>
                    <strong class="invoice-meta-val">${escapeHtml(cust)}</strong>
                </div>
            </div>
        </div>
        <div class="invoice-summary-wrap" style="justify-content: stretch;">
            <div class="invoice-summary-card" style="width: 100%;">
                <div class="invoice-sum-row" style="margin-bottom: 8px;">
                    <span>Payment Mode:</span>
                    <span class="badge-credit-pill">${escapeHtml(pay)}</span>
                </div>
                <div class="invoice-sum-row is-net-total">
                    <span>Net Total:</span>
                    <span class="net-total-val">৳ ${net}</span>
                </div>
            </div>
        </div>`;
}

// QUICK SALE & PURCHASE MODALS (MOBILE APP INTERFACE)
window.openQuickSale = function() {
    const modal = document.getElementById('quickSaleModal');
    if (modal) {
        modal.style.display = 'flex';
        document.body.classList.add('qs-modal-open');
        document.body.style.overflow = 'hidden';
    }
    const saleDate = document.getElementById('qs_sale_date');
    if (saleDate && !saleDate.value) {
        saleDate.value = new Date().toISOString().split('T')[0];
    }
    const memoInput = document.getElementById('qs_memo_no');
    if (memoInput) {
        memoInput.value = '';
    }

    // Populate customer dropdown if options are needed
    const custSelect = document.getElementById('qs_customer');
    if (custSelect && allCustomers && allCustomers.length) {
        const currentVal = custSelect.value || 'Nasim Store-HBL';
        custSelect.innerHTML = allCustomers.map(c => 
            `<option value="${escapeHtml(c.Customer_Name)}" ${c.Customer_Name === currentVal ? 'selected' : ''}>${escapeHtml(c.Customer_Name)}</option>`
        ).join('') + `<option value="WALK-IN" ${currentVal === 'WALK-IN' ? 'selected' : ''}>Walk-in Customer</option>`;
    }

    const qsPayMode = document.getElementById('qs_payment_mode');
    if (qsPayMode) {
        qsPayMode.value = 'Cash';
    }

    // Always start with empty quickCart
    quickCart = [];

    const wh = document.getElementById('qs_warehouse')?.value || 'W001';
    google.script.run.withSuccessHandler(data => { 
        quickProducts = data || []; 
    }).getBatchesForSale(wh);

    renderQuickCart();
    if (window.updateLiveCashSummary) updateLiveCashSummary();
};

window.toggleQsFullscreen = function() {
    const modal = document.getElementById('quickSaleModal');
    if (!modal) return;
    modal.classList.toggle('qs-force-fullscreen');
    const icon = document.getElementById('qsFullscreenIcon');
    if (icon) {
        if (modal.classList.contains('qs-force-fullscreen')) {
            icon.className = 'fas fa-compress';
        } else {
            icon.className = 'fas fa-expand';
        }
    }
};

window.onQuickSaleWarehouseChange = function(whId) {
    google.script.run.withSuccessHandler(data => { 
        quickProducts = data || []; 
    }).getBatchesForSale(whId);
};

window.filterQuickProducts = function(val) {
    const results = document.getElementById('qs_search_results');
    if (!results) return;
    if (!val || !val.trim()) { 
        // When focused with empty text, show top 6 products
        if (quickProducts && quickProducts.length) {
            results.innerHTML = quickProducts.slice(0, 8).map(p => `
                <div class="qs-dropdown-item" onclick="addQuickCartItem('${p.id}', '${escapeHtml(p.name)}', '${escapeHtml(p.batch || 'BT-20260830-001')}', ${p.price}, ${p.upc || 96}, ${p.stock})">
                    <div>
                        <strong style="color:#0f172a;">${escapeHtml(p.name)}</strong>
                        <div style="font-size:0.75rem; color:#64748b; margin-top:2px;">${escapeHtml(p.batch || '')} | 1 CTN = ${p.upc || 96} | Stk: ${p.stock}</div>
                    </div>
                    <strong style="color:#2563eb; font-size:0.9rem;">৳${formatBD(p.price)}</strong>
                </div>`).join('');
            results.style.display = 'block';
        } else {
            results.style.display = 'none';
        }
        return; 
    }
    const q = val.toLowerCase().trim();
    const matches = (quickProducts || []).filter(p => 
        (p.name && p.name.toLowerCase().includes(q)) || 
        (p.id && p.id.toLowerCase().includes(q)) ||
        (p.batch && p.batch.toLowerCase().includes(q)) ||
        (p.barcode && String(p.barcode).toLowerCase().includes(q)) ||
        (p.brand && p.brand.toLowerCase().includes(q))
    );
    if (matches.length) {
        results.innerHTML = matches.slice(0, 10).map(p => `
            <div class="qs-dropdown-item" onclick="addQuickCartItem('${p.id}', '${escapeHtml(p.name)}', '${escapeHtml(p.batch || 'BT-20260830-001')}', ${p.price}, ${p.upc || 96}, ${p.stock})">
                <div>
                    <strong style="color:#0f172a;">${escapeHtml(p.name)}</strong>
                    <div style="font-size:0.75rem; color:#64748b; margin-top:2px;">${escapeHtml(p.batch || '')} | 1 CTN = ${p.upc || 96} | Stk: ${p.stock}</div>
                </div>
                <strong style="color:#2563eb; font-size:0.9rem;">৳${formatBD(p.price)}</strong>
            </div>`).join('');
        results.style.display = 'block';
    } else {
        results.innerHTML = '<div style="padding:12px; color:#94a3b8; text-align:center; font-size:0.85rem;">No matching products found</div>';
        results.style.display = 'block';
    }
};

function getCartItemPataSize(item, upc) {
    const raw = parseInt(item && item.pataSize, 10);
    if (Number.isFinite(raw) && raw >= 1) return raw;
    return upc >= 10 ? 10 : upc;
}

function getCartUnitLabels() {
    const bn = typeof window.getAppLanguage === 'function' && window.getAppLanguage() === 'bn';
    return bn
        ? { box: 'বক্স', pata: 'পাতা', pcs: 'পিস', perBox: 'প্রতি বক্স', perPata: 'প্রতি পাতা', perPcs: 'প্রতি পিস', free: 'ফ্রি' }
        : { box: 'Box', pata: 'Pata', pcs: 'Pcs', perBox: 'Per Box', perPata: 'Per Pata', perPcs: 'Per Pcs', free: 'Free' };
}

function formatCartUnitRate(val) {
    const num = parseFloat(val) || 0;
    if (Math.abs(num - Math.round(num)) < 0.005) return formatBD(Math.round(num));
    return formatBD(Number(num.toFixed(2)));
}

function getActiveUnitQty(item, isPurchase = false) {
    const mode = item.unitMode || 'pata';
    if (mode === 'pata') return parseInt(item.pataQty) || 0;
    if (mode === 'pcs') return parseInt(isPurchase ? item.loosePcs : item.pcsQty) || 0;
    return parseInt(item.ctnQty) || 0;
}

function setActiveUnitQty(item, qty, isPurchase = false) {
    const clean = Math.max(0, parseInt(qty) || 0);
    const mode = item.unitMode || 'pata';
    item.ctnQty = 0;
    item.pataQty = 0;
    if (isPurchase) item.loosePcs = 0;
    else item.pcsQty = 0;

    if (mode === 'pata') item.pataQty = clean;
    else if (mode === 'pcs') {
        if (isPurchase) item.loosePcs = clean;
        else item.pcsQty = clean;
    } else {
        item.ctnQty = clean;
    }
}

function computeCartPaidPcs(item, upc, isPurchase = false) {
    const pataSize = getCartItemPataSize(item, upc);
    const ctnQty = parseInt(item.ctnQty) || 0;
    const pataQty = parseInt(item.pataQty) || 0;
    const pcsQty = parseInt(isPurchase ? item.loosePcs : item.pcsQty) || 0;
    return (ctnQty * upc) + (pataQty * pataSize) + pcsQty;
}

window.addQuickCartItem = function(id, name, batchNo, price, upc, stock, pataSizeOverride, defaultUnitOverride) {
    const cleanUpc = Math.max(1, parseInt(upc) || 1);
    const meta = (quickProducts || []).find(p => (p.id || p.Product_ID) === id)
        || (allProducts || []).find(p => (p.Product_ID || p.product_id || p.id) === id)
        || (productMap && productMap[id])
        || null;
    const rawPata = pataSizeOverride !== undefined
        ? pataSizeOverride
        : (meta ? (meta.pataSize !== undefined ? meta.pataSize : (meta.Pata_Size !== undefined ? meta.Pata_Size : meta.pata_size)) : undefined);
    const resolvedPata = Math.max(1, Math.min(cleanUpc, parseInt(rawPata, 10) || (cleanUpc >= 10 ? 10 : cleanUpc)));
    const rawUnit = String(defaultUnitOverride || 'pata').toLowerCase();
    const resolvedUnit = (rawUnit === 'box' || rawUnit === 'pcs') ? rawUnit : 'pata';

    const existing = quickCart.find(i => i.id === id && i.batchNo === batchNo);
    if (existing) {
        const curQty = getActiveUnitQty(existing, false);
        setActiveUnitQty(existing, curQty + 1, false);
    } else {
        quickCart.push({
            id,
            name,
            batchNo: batchNo || 'BT-20260830-001',
            price: parseFloat(price) || 0,
            upc: cleanUpc,
            pataSize: resolvedPata,
            unitMode: resolvedUnit,
            ctnQty: resolvedUnit === 'box' ? 1 : 0,
            pataQty: resolvedUnit === 'pata' ? 1 : 0,
            pcsQty: resolvedUnit === 'pcs' ? 1 : 0,
            freeQty: 0,
            stock: stock || 100
        });
    }
    const results = document.getElementById('qs_search_results');
    if (results) results.style.display = 'none';
    const sInput = document.getElementById('qs_prod_search');
    if (sInput) sInput.value = '';
    renderQuickCart();
};

window.setQsUnitMode = function(idx, mode) {
    const item = quickCart[idx];
    if (!item || (mode !== 'box' && mode !== 'pata' && mode !== 'pcs')) return;
    if (item.unitMode === mode) return;
    const currentQty = Math.max(1, getActiveUnitQty(item, false));
    item.unitMode = mode;
    setActiveUnitQty(item, currentQty, false);
    renderQuickCart();
};

window.stepQsUnitQty = function(idx, delta) {
    const item = quickCart[idx];
    if (!item) return;
    const cur = getActiveUnitQty(item, false);
    setActiveUnitQty(item, Math.max(0, cur + delta), false);
    renderQuickCart();
};

window.updateQsUnitQty = function(idx, val, isTyping = false) {
    const item = quickCart[idx];
    if (!item) return;
    setActiveUnitQty(item, Math.max(0, parseInt(val) || 0), false);
    if (isTyping) {
        const upc = Math.max(1, parseInt(item.upc) || 1);
        const paidPcs = computeCartPaidPcs(item, upc, false);
        const lineTotal = Math.round(paidPcs * (parseFloat(item.price) || 0));
        const pcsBadge = document.getElementById(`qs_pcs_badge_${idx}`);
        if (pcsBadge) pcsBadge.textContent = `= ${paidPcs} pcs`;
        const totEl = document.getElementById(`qs_line_total_${idx}`);
        if (totEl) totEl.textContent = `৳ ${formatBD(lineTotal)}`;
        calculateQuickTotal();
    } else {
        renderQuickCart();
    }
};

window.updateQsPataSize = function(idx, val) {
    const item = quickCart[idx];
    if (!item) return;
    const upc = Math.max(1, parseInt(item.upc) || 1);
    item.pataSize = Math.max(1, Math.min(upc, parseInt(val) || 1));
    renderQuickCart();
};

window.stepQsCtn = function(idx, delta) {
    if (!quickCart[idx]) return;
    const cur = parseInt(quickCart[idx].ctnQty) || 0;
    quickCart[idx].ctnQty = Math.max(0, cur + delta);
    renderQuickCart();
};

window.updateQsCtnQty = function(idx, val, isTyping = false) {
    if (!quickCart[idx]) return;
    quickCart[idx].ctnQty = Math.max(0, parseInt(val) || 0);
    if (isTyping) calculateQuickTotal();
    else renderQuickCart();
};

window.stepQsPcs = function(idx, delta) {
    if (!quickCart[idx]) return;
    const cur = parseInt(quickCart[idx].pcsQty) || 0;
    quickCart[idx].pcsQty = Math.max(0, cur + delta);
    renderQuickCart();
};

window.updateQsPcsQty = function(idx, val, isTyping = false) {
    if (!quickCart[idx]) return;
    quickCart[idx].pcsQty = Math.max(0, parseInt(val) || 0);
    if (isTyping) calculateQuickTotal();
    else renderQuickCart();
};

window.stepQsFree = function(idx, delta) {
    if (!quickCart[idx]) return;
    const cur = parseInt(quickCart[idx].freeQty) || 0;
    quickCart[idx].freeQty = Math.max(0, cur + delta);
    renderQuickCart();
};

window.updateQsFreeQty = function(idx, val, isTyping = false) {
    if (!quickCart[idx]) return;
    quickCart[idx].freeQty = Math.max(0, parseInt(val) || 0);
    if (isTyping) calculateQuickTotal();
    else renderQuickCart();
};

window.removeQuickCartItem = function(idx) {
    quickCart.splice(idx, 1);
    renderQuickCart();
};

window.renderQuickCart = function() {
    const container = document.getElementById('quickCartItems');
    if (!container) return;
    if (!quickCart.length) {
        container.innerHTML = `
            <div style="background:#ffffff; border:1px dashed #cbd5e1; border-radius:12px; padding:24px 16px; text-align:center; color:#94a3b8; margin-bottom:10px;">
                <i class="fas fa-shopping-basket fa-2x" style="opacity:0.35; margin-bottom:8px; display:block;"></i>
                <div style="font-weight:700; color:#475569;">Quick Cart is Empty</div>
                <div style="font-size:0.78rem; margin-top:2px;">Search and add products above.</div>
            </div>`;
        calculateQuickTotal();
        return;
    }

    const labels = getCartUnitLabels();

    container.innerHTML = quickCart.map((item, idx) => {
        const upc = Math.max(1, parseInt(item.upc) || 1);
        const pataSize = getCartItemPataSize(item, upc);
        const mode = item.unitMode || 'pata';
        const activeQty = getActiveUnitQty(item, false);
        const freeQty = parseInt(item.freeQty) || 0;
        const paidPcs = computeCartPaidPcs(item, upc, false);
        const price = parseFloat(item.price) || 0;
        const itemTotal = Math.round(paidPcs * price);

        const unitRate = mode === 'box' ? price * upc : (mode === 'pata' ? price * pataSize : price);
        const perUnitLabel = mode === 'box' ? labels.perBox : (mode === 'pata' ? labels.perPata : labels.perPcs);

        return `
        <div class="qs-item-card">
            <div class="qs-card-top-row">
                <div class="qs-card-title">${escapeHtml(item.name)}</div>
                <button type="button" class="qs-trash-btn" onclick="removeQuickCartItem(${idx})" title="Remove">
                    <i class="fas fa-trash-alt"></i>
                </button>
            </div>
            <div class="qs-card-mid-row">
                <div class="qs-card-mid-left">
                    <span>Batch: <strong>${escapeHtml(item.batchNo || 'BT-20260830-001')}</strong></span>
                    <span style="color:#cbd5e1;">|</span>
                    <span>৳${price.toFixed(2)}</span>
                    <strong style="color: #2563eb;">(1 CTN = ${upc})</strong>
                    <span class="qs-pcs-badge" id="qs_pcs_badge_${idx}">= ${paidPcs} pcs</span>
                </div>
                <div class="qs-card-price-total" id="qs_line_total_${idx}">৳ ${formatBD(itemTotal)}</div>
            </div>

            <!-- Screenshot-Style Box / Pata / Pcs Unit Selector & Stepper Row -->
            <div class="unit-pill-stepper-row">
                <div class="unit-pill-group" role="tablist" aria-label="Unit type">
                    <button type="button" class="unit-pill-btn ${mode === 'box' ? 'active' : ''}" onclick="setQsUnitMode(${idx}, 'box')">${labels.box}</button>
                    <button type="button" class="unit-pill-btn ${mode === 'pata' ? 'active' : ''}" onclick="setQsUnitMode(${idx}, 'pata')">${labels.pata}</button>
                    <button type="button" class="unit-pill-btn ${mode === 'pcs' ? 'active' : ''}" onclick="setQsUnitMode(${idx}, 'pcs')">${labels.pcs}</button>
                </div>
                <div class="unit-price-meta">
                    <div class="unit-price-value">৳${formatCartUnitRate(unitRate)}</div>
                    <div class="unit-price-label">${perUnitLabel}</div>
                </div>
                <div class="unit-circle-stepper">
                    <button type="button" class="unit-circle-btn minus" onclick="stepQsUnitQty(${idx}, -1)" aria-label="Decrease Quantity">−</button>
                    <input type="number" class="unit-circle-input" value="${activeQty}" min="0" inputmode="numeric" pattern="[0-9]*" oninput="updateQsUnitQty(${idx}, this.value, true)" onchange="renderQuickCart()">
                    <button type="button" class="unit-circle-btn plus" onclick="stepQsUnitQty(${idx}, 1)" aria-label="Increase Quantity">+</button>
                </div>
            </div>
        </div>`;
    }).join('');

    calculateQuickTotal();
};

window.calculateQuickTotal = function() {
    let sub = 0;
    quickCart.forEach(item => {
        const upc = Math.max(1, parseInt(item.upc) || 1);
        const paidPcs = computeCartPaidPcs(item, upc, false);
        sub += Math.round(paidPcs * (parseFloat(item.price) || 0));
    });

    const disc = parseFloat(document.getElementById('qs_discount')?.value) || 0;
    const tax = parseFloat(document.getElementById('qs_tax')?.value) || 0;
    const grand = Math.max(0, sub - disc + tax);

    const tot = document.getElementById('qs_total_text');
    if (tot) tot.textContent = formatBD(grand);

    const payMode = document.getElementById('qs_payment_mode')?.value || 'Cash';
    const paidInp = document.getElementById('qs_paid');
    const dueEl = document.getElementById('qs_due');
    const paidVal = paidInp?.value;

    if (paidVal === undefined || paidVal === '') {
        if (payMode === 'Cash' || payMode === 'Bank' || payMode === 'Bkash') {
            if (dueEl) dueEl.value = '0';
        } else {
            if (dueEl) dueEl.value = String(grand);
        }
    } else {
        const paid = parseFloat(paidVal) || 0;
        if (dueEl) dueEl.value = String(Math.max(0, grand - paid));
    }
};

window.onQsPaymentModeChange = function() {
    const payMode = document.getElementById('qs_payment_mode')?.value || 'Cash';
    const paidInp = document.getElementById('qs_paid');
    if (payMode === 'Cash' || payMode === 'Bank' || payMode === 'Bkash') {
        window.qsFullPaid();
    } else if (payMode.includes('Credit')) {
        if (paidInp) paidInp.value = '0';
        calculateQuickTotal();
    }
};

window.clearQuickCart = function() { 
    quickCart = []; 
    renderQuickCart(); 
};

window.qsFullPaid = function() {
    let sub = 0;
    quickCart.forEach(item => {
        const upc = Math.max(1, parseInt(item.upc) || 1);
        const paidPcs = computeCartPaidPcs(item, upc, false);
        sub += Math.round(paidPcs * (parseFloat(item.price) || 0));
    });
    const disc = parseFloat(document.getElementById('qs_discount')?.value) || 0;
    const tax = parseFloat(document.getElementById('qs_tax')?.value) || 0;
    const grand = Math.max(0, sub - disc + tax);

    const paidEl = document.getElementById('qs_paid');
    if (paidEl) paidEl.value = grand > 0 ? grand.toFixed(2) : '0.00';
    calculateQuickTotal();
};

let isQuickSaleProcessing = false;

window.submitQuickSale = function() {
    if (isQuickSaleProcessing) {
        console.warn("Quick sale is currently being processed. Ignoring multiple clicks.");
        return;
    }
    if (!quickCart.length) return showAlertModal("Validation", "Cart is empty.");

    const qsBtn = document.getElementById('btnQuickSaleSubmit') || document.querySelector('.qs-btn-submit');
    const origBtnHtml = qsBtn ? qsBtn.innerHTML : '';

    const unlockQsBtn = () => {
        isQuickSaleProcessing = false;
        if (qsBtn) {
            qsBtn.disabled = false;
            qsBtn.style.pointerEvents = 'auto';
            qsBtn.style.opacity = '1';
            qsBtn.innerHTML = origBtnHtml || 'SUBMIT';
        }
    };

    isQuickSaleProcessing = true;
    if (qsBtn) {
        qsBtn.disabled = true;
        qsBtn.style.pointerEvents = 'none';
        qsBtn.style.opacity = '0.65';
        qsBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing...';
    }

    let sub = 0;
    const itemsPayload = quickCart.map(item => {
        const upc = Math.max(1, parseInt(item.upc) || 1);
        const freeQty = parseInt(item.freeQty) || 0;
        const paidPcs = computeCartPaidPcs(item, upc, false);
        const totalDeductPcs = paidPcs + freeQty;
        const itemTotal = Math.round(paidPcs * (parseFloat(item.price) || 0));
        sub += itemTotal;
        return {
            id: item.id,
            name: item.name,
            batchNo: item.batchNo,
            price: item.price,
            qty: paidPcs,
            freeQty: freeQty,
            deductQty: totalDeductPcs
        };
    });

    const disc = parseFloat(document.getElementById('qs_discount')?.value) || 0;
    const tax = parseFloat(document.getElementById('qs_tax')?.value) || 0;
    const grand = Math.max(0, sub - disc + tax);
    const payMode = document.getElementById('qs_payment_mode')?.value || 'Cash';
    const paidRaw = document.getElementById('qs_paid')?.value;

    let paid = 0;
    if (paidRaw !== undefined && paidRaw !== '' && !isNaN(parseFloat(paidRaw))) {
        paid = parseFloat(paidRaw);
    } else if (payMode === 'Cash' || payMode === 'Bank' || payMode === 'Bkash') {
        paid = grand;
    } else {
        paid = 0;
    }

    const memoNo = document.getElementById('qs_memo_no')?.value.trim() || '23456';
    const custName = document.getElementById('qs_customer')?.value || 'Nasim Store-HBL';
    const foundCust = (allCustomers || []).find(c => c.Customer_Name === custName);
    const custId = foundCust ? foundCust.Customer_ID : (custName === 'WALK-IN' || custName === 'Walk-in Customer' ? 'WALK-IN' : 'CST0001');

    const payload = {
        warehouseId: document.getElementById('qs_warehouse')?.value || 'W001',
        memoNo: memoNo,
        customerId: custId,
        date: document.getElementById('qs_sale_date')?.value || new Date().toISOString().split('T')[0],
        items: itemsPayload,
        subtotal: sub,
        grandTotal: grand,
        discount: disc,
        paymentMode: payMode,
        paidAmount: paid,
        dueAmount: Math.max(0, grand - paid),
        clientToken: `QS-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`
    };

    google.script.run
        .withSuccessHandler(res => {
            unlockQsBtn();
            if (res && res.success) {
                const formContainer = document.getElementById('qs_form_container');
                if (formContainer) formContainer.style.display = 'none';
                const invoiceEl = document.getElementById('qs_success_invoice_no');
                if (invoiceEl) invoiceEl.innerText = res.invoiceNo;
                const successScreen = document.getElementById('qs_success_screen');
                if (successScreen) successScreen.style.display = 'flex';
                if (window.loadPosRecentSales) loadPosRecentSales();
                if (window.loadDashboardData) loadDashboardData();
                if (window.loadDepositsView) loadDepositsView();
                if (window.updateLiveCashSummary) updateLiveCashSummary();
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to process sale.");
            }
        })
        .withFailureHandler(err => {
            unlockQsBtn();
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to process quick sale.");
        })
        .createBulkSale(payload);
};

window.resetQuickSaleUI = function() {
    quickCart = [];
    const qsPayMode = document.getElementById('qs_payment_mode');
    if (qsPayMode) {
        qsPayMode.value = 'Cash';
    }
    const formContainer = document.getElementById('qs_form_container');
    if (formContainer) formContainer.style.display = 'flex';
    const successScreen = document.getElementById('qs_success_screen');
    if (successScreen) successScreen.style.display = 'none';
    closeModal('quickSaleModal');
};

// Global click listener to close Quick Sale & Quick Purchase dropdown when clicked outside
document.addEventListener('click', function(e) {
    const searchBar = document.querySelector('#quickSaleModal .qs-search-bar');
    const dropdown = document.getElementById('qs_search_results');
    if (dropdown && searchBar && !searchBar.contains(e.target) && !dropdown.contains(e.target)) {
        dropdown.style.display = 'none';
    }

    const qpSearchBar = document.querySelector('#quickPurchaseModule .qs-search-bar');
    const qpDropdown = document.getElementById('qp_results');
    if (qpDropdown && qpSearchBar && !qpSearchBar.contains(e.target) && !qpDropdown.contains(e.target)) {
        qpDropdown.style.display = 'none';
    }
});

// QUICK PURCHASE (MOBILE APP INTERFACE)
window.openQuickPurchase = function() {
    const modal = document.getElementById('quickPurchaseModule');
    if (modal) modal.style.display = 'flex';

    // Reset UI to form
    const formCont = document.getElementById('qp_form_container');
    const succScreen = document.getElementById('qp_success_screen');
    if (formCont) formCont.style.display = 'flex';
    if (succScreen) succScreen.style.display = 'none';

    // Set purchase date if empty
    const purchDate = document.getElementById('qp_purchase_date');
    if (purchDate && !purchDate.value) {
        purchDate.value = new Date().toISOString().split('T')[0];
    }

    // Set auto PO invoice number
    const invNoEl = document.getElementById('qp_invoice_no');
    if (invNoEl && !invNoEl.value) {
        invNoEl.value = 'PO-' + new Date().toISOString().slice(0,10).replace(/-/g,'') + '-' + Math.floor(100 + Math.random()*900);
    }

    // Populate Warehouses
    google.script.run.withSuccessHandler(data => {
        warehouseList = data || [];
        const whSel = document.getElementById('qp_warehouse_select');
        if (whSel) {
            whSel.innerHTML = warehouseList.map(w => `<option value="${w.Warehouse_ID}">${w.Warehouse_Name}</option>`).join('');
            const mb = warehouseList.find(w => (w.Warehouse_Name || '').toLowerCase().includes('moulovi'));
            if (mb) whSel.value = mb.Warehouse_ID;
        }
    }).getWarehouses();

    // Populate Suppliers
    google.script.run.withSuccessHandler(data => {
        (data || []).forEach(s => supplierMap[s.Supplier_ID] = s.Supplier_Name);
        const suppSel = document.getElementById('qp_supplier_select');
        if (suppSel) {
            suppSel.innerHTML = (data || []).map((s, idx) => `<option value="${s.Supplier_ID}" ${idx === 0 ? 'selected' : ''}>${s.Supplier_Name}</option>`).join('');
        }
    }).getData('Suppliers');

    // Populate Products
    if (allProducts && allProducts.length) {
        qp_master_products = allProducts;
    }
    google.script.run.withSuccessHandler(prods => {
        allProducts = prods || [];
        qp_master_products = prods || [];
        (prods || []).forEach(p => {
            if (p.Product_ID) productMap[p.Product_ID] = p;
            if (p.product_id) productMap[p.product_id] = p;
        });
    }).getData('Products');

    // Render Cart
    qp_renderCart();
};

window.closeQuickPurchase = function() {
    if (typeof window.closeQpBarcodeScanner === 'function') window.closeQpBarcodeScanner();
    if (typeof window.closeStripScanner === 'function') window.closeStripScanner();
    closeModal('quickPurchaseModule');
    const dd = document.getElementById('qp_results');
    if (dd) dd.style.display = 'none';
};

window.qp_resetUI = function() {
    if (typeof window.closeQpBarcodeScanner === 'function') window.closeQpBarcodeScanner();
    const formCont = document.getElementById('qp_form_container');
    const succScreen = document.getElementById('qp_success_screen');
    if (formCont) formCont.style.display = 'flex';
    if (succScreen) succScreen.style.display = 'none';
    qp_cart = [];
    qp_renderCart();
};

window.qp_filterProducts = function(val) {
    const dd = document.getElementById('qp_results');
    if (!dd) return;
    if (!val || val.trim().length === 0) {
        dd.style.display = 'none';
        return;
    }
    const q = val.toLowerCase().trim();
    const prods = (qp_master_products && qp_master_products.length) ? qp_master_products : (allProducts && allProducts.length ? allProducts : Object.values(productMap || {}));
    const matches = prods.filter(p => {
        if (!p) return false;
        const name = String(p.Product_Name || p.product_name || '').toLowerCase();
        const id = String(p.Product_ID || p.product_id || '').toLowerCase();
        const b = String(p.Barcode || p.barcode || '').toLowerCase();
        return name.includes(q) || id.includes(q) || b.includes(q);
    });

    if (matches.length) {
        dd.innerHTML = matches.slice(0, 15).map(p => {
            const pId = p.Product_ID || p.product_id;
            const pName = p.Product_Name || p.product_name;
            const b = p.Barcode || p.barcode || '';
            const uCost = parseFloat(p.Cost_Price || p.cost_price || p.Unit_Price || p.unit_price || 0) || 0;
            const pack = p.UPC || p.upc || p.Pack_Size || p.pack_size || 1;
            return `
            <div class="qs-dropdown-item" onclick="qp_selectProduct('${pId}')">
                <div>
                    <div style="font-weight:700; color:#0f172a; display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                        <span>${escapeHtml(pName)}</span>
                        ${b ? `<span style="font-family:monospace; font-size:0.72rem; color:#4361ee; background:#eef2ff; padding:1px 6px; border-radius:4px; font-weight:700;"><i class="fas fa-barcode"></i> ${escapeHtml(b)}</span>` : ''}
                    </div>
                    <div style="font-size:0.75rem; color:#64748b; margin-top:2px;">
                        <span>Code: <strong>${pId}</strong> | Pack: <strong>${pack} pcs/CTN</strong></span>
                    </div>
                </div>
                <div style="text-align:right;">
                    <div style="font-weight:700; color:#059669;">৳${formatBD(uCost)}</div>
                    <div style="font-size:0.72rem; color:#64748b;">Cost/pc</div>
                </div>
            </div>`;
        }).join('');
        dd.style.display = 'block';
    } else {
        dd.innerHTML = '<div style="padding:14px; color:#94a3b8; text-align:center; font-size:0.85rem;">No matching products found</div>';
        dd.style.display = 'block';
    }
};

window.qp_scanBarcodeDirect = function(code) {
    const val = (code !== undefined && code !== null) ? String(code).trim() : (document.getElementById('qp_search_input')?.value.trim() || '');
    if (!val) {
        if (typeof window.openQpBarcodeScanner === 'function') {
            window.openQpBarcodeScanner();
        } else {
            const inp = document.getElementById('qp_search_input');
            if (inp) inp.focus();
        }
        return;
    }
    const clean = val.toLowerCase();
    const stripped = clean.replace(/^0+/, '');
    const prods = (qp_master_products && qp_master_products.length) ? qp_master_products : (allProducts && allProducts.length ? allProducts : Object.values(productMap || {}));
    const match = prods.find(p => {
        if (!p) return false;
        const b = String(p.Barcode || p.barcode || '').trim().toLowerCase();
        const id = String(p.Product_ID || p.product_id || p.id || '').trim().toLowerCase();
        if ((b && b === clean) || (id && id === clean)) return true;
        if (b && stripped && b.replace(/^0+/, '') === stripped) return true;
        return false;
    });

    if (match) {
        const prodId = match.Product_ID || match.product_id || match.id;
        qp_selectProduct(prodId);
        const inp = document.getElementById('qp_search_input');
        if (inp) inp.value = '';
        const tip = document.getElementById('qp_barcode_tip');
        if (tip) {
            tip.textContent = `✓ Added: ${match.Product_Name || match.product_name || prodId}`;
            tip.style.color = '#10b981';
            setTimeout(() => { if (tip) tip.textContent = ''; }, 3000);
        }
    } else {
        const tip = document.getElementById('qp_barcode_tip');
        if (tip) {
            tip.textContent = `✗ Not Found: ${val}`;
            tip.style.color = '#ef4444';
            setTimeout(() => { if (tip) tip.textContent = ''; }, 3000);
        }
        showAlertModal("Barcode Not Found", `No product matches barcode or code: <strong>${escapeHtml(val)}</strong>.<br><small style="color:#64748b;">Please select from the search dropdown or verify product barcode in catalog.</small>`);
    }
};

window.qp_selectProduct = function(productId, scannedMeta = null) {
    const prods = (qp_master_products && qp_master_products.length) ? qp_master_products : (allProducts && allProducts.length ? allProducts : Object.values(productMap || {}));
    const p = prods.find(item => (item.Product_ID || item.product_id || item.id) === productId) || productMap[productId];
    if (!p) return;

    const actualId = p.Product_ID || p.product_id || p.id || productId;
    const actualName = p.Product_Name || p.product_name || p.name || 'Product';
    let packSize = parseInt(p.UPC || p.upc || p.Pack_Size || p.pack_size || p.Carton_Size || 1) || 1;
    if (packSize <= 0) packSize = 1;

    const scannedBatch = scannedMeta && scannedMeta.batchNo ? String(scannedMeta.batchNo).trim() : '';
    const scannedExpiry = scannedMeta && /^\d{4}-\d{2}-\d{2}$/.test(String(scannedMeta.expiryDate || '')) ? String(scannedMeta.expiryDate) : '';
    const scannedMrp = scannedMeta && parseFloat(scannedMeta.mrpPrice) > 0 ? parseFloat(scannedMeta.mrpPrice) : 0;

    const uCost = parseFloat(p.Cost_Price || p.cost_price || p.Unit_Price || p.unit_price || 0) || 0;
    const sPrice = parseFloat(p.Sale_Price || p.sale_price || p.price || 0) || 0;
    const mPrice = scannedMrp || parseFloat(p.MRP_Price || p.mrp_price || p.mrp || 0) || (sPrice ? Math.round(sPrice * 1.1) : 0);
    const cCost = uCost * packSize;

    // Check if already in cart
    const existing = qp_cart.find(item => item.id === actualId);
    if (existing) {
        const curQty = getActiveUnitQty(existing, true);
        setActiveUnitQty(existing, curQty + 1, true);
        if (scannedBatch) existing.batch = scannedBatch;
        if (scannedExpiry) existing.expiry = scannedExpiry;
        if (scannedMrp > 0) existing.mrpPrice = scannedMrp;
        qp_syncItemTotal(qp_cart.indexOf(existing));
    } else {
        const expDate = new Date();
        expDate.setFullYear(expDate.getFullYear() + 1);
        const batchNo = scannedBatch || `BT-${new Date().toISOString().slice(0,10).replace(/-/g,'')}-${Math.floor(1000 + Math.random()*9000)}`;
        const resolvedExpiry = scannedExpiry || (p.Expiry_Date || p.expiry_date ? String(p.Expiry_Date || p.expiry_date).split('T')[0] : expDate.toISOString().split('T')[0]);

        const rawPata = p.Pata_Size !== undefined ? p.Pata_Size : (p.pata_size !== undefined ? p.pata_size : p.pataSize);
        const resolvedPata = Math.max(1, Math.min(packSize, parseInt(rawPata, 10) || (packSize >= 10 ? 10 : packSize)));
        const resolvedUnit = 'pata';
        const initialPaidPcs = resolvedPata;

        qp_cart.push({
            id: actualId,
            name: actualName,
            barcode: p.Barcode || p.barcode || '',
            packSize: packSize,
            pataSize: resolvedPata,
            unitMode: resolvedUnit,
            batch: batchNo,
            expiry: resolvedExpiry,
            ctnQty: resolvedUnit === 'box' ? 1 : 0,
            pataQty: resolvedUnit === 'pata' ? 1 : 0,
            loosePcs: resolvedUnit === 'pcs' ? 1 : 0,
            freeQty: 0,
            paidQty: initialPaidPcs,
            inboundStk: initialPaidPcs,
            unitCost: uCost,
            ctnCost: cCost,
            salePrice: sPrice,
            mrpPrice: mPrice,
            total: Math.round(initialPaidPcs * uCost)
        });
    }

    const sInp = document.getElementById('qp_search_input');
    if (sInp) sInp.value = '';
    const dd = document.getElementById('qp_results');
    if (dd) dd.style.display = 'none';

    qp_renderCart();
};

window.setQpUnitMode = function(idx, mode) {
    const item = qp_cart[idx];
    if (!item || (mode !== 'box' && mode !== 'pata' && mode !== 'pcs')) return;
    if (item.unitMode === mode) return;
    const currentQty = Math.max(1, getActiveUnitQty(item, true));
    item.unitMode = mode;
    setActiveUnitQty(item, currentQty, true);
    qp_syncItemTotal(idx);
    qp_renderCart();
};

window.stepQpUnitQty = function(idx, delta) {
    const item = qp_cart[idx];
    if (!item) return;
    const cur = getActiveUnitQty(item, true);
    setActiveUnitQty(item, Math.max(0, cur + delta), true);
    qp_syncItemTotal(idx);
    qp_renderCart();
};

window.updateQpUnitQty = function(idx, val, isTyping = false) {
    const item = qp_cart[idx];
    if (!item) return;
    setActiveUnitQty(item, Math.max(0, parseInt(val) || 0), true);
    qp_syncItemTotal(idx);
    if (isTyping) {
        const pcsBadge = document.getElementById(`qp_pcs_badge_${idx}`);
        if (pcsBadge) pcsBadge.textContent = `= ${item.inboundStk} pcs`;
        const totEl = document.getElementById(`qp_line_total_${idx}`);
        if (totEl) totEl.textContent = `৳ ${formatBD(item.total)}`;
        qp_calculateTotals();
    } else {
        qp_renderCart();
    }
};

window.updateQpPataSize = function(idx, val) {
    const item = qp_cart[idx];
    if (!item) return;
    const upc = Math.max(1, parseInt(item.packSize) || 1);
    item.pataSize = Math.max(1, Math.min(upc, parseInt(val) || 1));
    qp_syncItemTotal(idx);
    qp_renderCart();
};

window.stepQpCtn = function(idx, delta) {
    if (!qp_cart[idx]) return;
    const cur = parseInt(qp_cart[idx].ctnQty) || 0;
    qp_cart[idx].ctnQty = Math.max(0, cur + delta);
    qp_syncItemTotal(idx);
    qp_renderCart();
};

window.stepQpLoose = function(idx, delta) {
    if (!qp_cart[idx]) return;
    const cur = parseInt(qp_cart[idx].loosePcs) || 0;
    qp_cart[idx].loosePcs = Math.max(0, cur + delta);
    qp_syncItemTotal(idx);
    qp_renderCart();
};

window.stepQpFree = function(idx, delta) {
    if (!qp_cart[idx]) return;
    const cur = parseInt(qp_cart[idx].freeQty) || 0;
    qp_cart[idx].freeQty = Math.max(0, cur + delta);
    qp_syncItemTotal(idx);
    qp_renderCart();
};

window.updateQpCtnQty = function(idx, val, isTyping = false) {
    if (!qp_cart[idx]) return;
    qp_cart[idx].ctnQty = Math.max(0, parseInt(val) || 0);
    qp_syncItemTotal(idx);
    if (isTyping) qp_calculateTotals();
    else qp_renderCart();
};

window.updateQpLooseQty = function(idx, val, isTyping = false) {
    if (!qp_cart[idx]) return;
    qp_cart[idx].loosePcs = Math.max(0, parseInt(val) || 0);
    qp_syncItemTotal(idx);
    if (isTyping) qp_calculateTotals();
    else qp_renderCart();
};

window.updateQpFreeQty = function(idx, val, isTyping = false) {
    if (!qp_cart[idx]) return;
    qp_cart[idx].freeQty = Math.max(0, parseInt(val) || 0);
    qp_syncItemTotal(idx);
    if (isTyping) qp_calculateTotals();
    else qp_renderCart();
};

window.qp_updateCost = function(idx, val) {
    if (!qp_cart[idx]) return;
    qp_cart[idx].unitCost = Math.max(0, parseFloat(val) || 0);
    qp_syncItemTotal(idx);
    const totEl = document.getElementById(`qp_line_total_${idx}`);
    if (totEl) totEl.textContent = `৳ ${formatBD(qp_cart[idx].total)}`;
    const rateEl = document.getElementById(`qp_unit_rate_${idx}`);
    if (rateEl) {
        const upc = Math.max(1, parseInt(qp_cart[idx].packSize) || 1);
        const pataSize = getCartItemPataSize(qp_cart[idx], upc);
        const mode = qp_cart[idx].unitMode || 'pata';
        const rate = mode === 'box' ? qp_cart[idx].unitCost * upc : (mode === 'pata' ? qp_cart[idx].unitCost * pataSize : qp_cart[idx].unitCost);
        rateEl.textContent = `৳${formatCartUnitRate(rate)}`;
    }
    qp_calculateTotals();
};

window.qp_updateSalePrice = function(idx, val) {
    if (!qp_cart[idx]) return;
    qp_cart[idx].salePrice = Math.max(0, parseFloat(val) || 0);
};

window.qp_updateMrpPrice = function(idx, val) {
    if (!qp_cart[idx]) return;
    qp_cart[idx].mrpPrice = Math.max(0, parseFloat(val) || 0);
};

window.qp_updateBatch = function(idx, val) {
    if (!qp_cart[idx]) return;
    qp_cart[idx].batch = val;
};

window.qp_updateExpiry = function(idx, val) {
    if (!qp_cart[idx]) return;
    qp_cart[idx].expiry = val;
};

function qp_syncItemTotal(idx) {
    const item = qp_cart[idx];
    if (!item) return;
    const upc = Math.max(1, parseInt(item.packSize) || 1);
    item.paidQty = computeCartPaidPcs(item, upc, true);
    item.inboundStk = item.paidQty + (parseInt(item.freeQty) || 0);
    item.total = Math.round(item.paidQty * (parseFloat(item.unitCost) || 0));
}

window.qp_removeItem = function(idx) {
    qp_cart.splice(idx, 1);
    qp_renderCart();
};

window.qp_clearCart = function() {
    qp_cart = [];
    qp_renderCart();
};

window.qp_renderCart = function() {
    const container = document.getElementById('quickPurchCartItems');
    if (!container) return;

    if (!qp_cart.length) {
        container.innerHTML = `
            <div style="background:#ffffff; border:1.5px dashed #cbd5e1; border-radius:12px; padding:26px 16px; text-align:center; color:#94a3b8; margin-bottom:12px;">
                <i class="fas fa-truck-loading fa-2x" style="opacity:0.35; margin-bottom:8px; display:block; color:#10b981;"></i>
                <div style="font-weight:700; color:#475569;">Purchase Cart is Empty</div>
                <div style="font-size:0.78rem; margin-top:2px;">Search and add products above to receive stock.</div>
            </div>`;
        qp_calculateTotals();
        return;
    }

    const labels = getCartUnitLabels();

    container.innerHTML = qp_cart.map((item, idx) => {
        const upc = Math.max(1, parseInt(item.packSize) || 1);
        const pataSize = getCartItemPataSize(item, upc);
        const mode = item.unitMode || 'pata';
        const activeQty = getActiveUnitQty(item, true);
        const freeQty = parseInt(item.freeQty) || 0;
        const paidPcs = computeCartPaidPcs(item, upc, true);
        const unitCost = parseFloat(item.unitCost) || 0;
        const salePrice = parseFloat(item.salePrice) || 0;
        const mrpPrice = parseFloat(item.mrpPrice) || 0;
        const lineTotal = Math.round(paidPcs * unitCost);

        const unitRate = mode === 'box' ? unitCost * upc : (mode === 'pata' ? unitCost * pataSize : unitCost);
        const perUnitLabel = mode === 'box' ? labels.perBox : (mode === 'pata' ? labels.perPata : labels.perPcs);

        return `
        <div class="qs-item-card" style="border-left: 4px solid #10b981;">
            <div class="qs-card-top-row">
                <div class="qs-card-title" style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    <span>${escapeHtml(item.name)}</span>
                    ${item.barcode ? `<span style="font-family: monospace; font-size: 0.72rem; background: rgba(67,97,238,0.08); color: #4361ee; padding: 1px 6px; border-radius: 4px; font-weight: 700; border: 1px dashed rgba(67,97,238,0.3);"><i class="fas fa-barcode"></i> ${escapeHtml(item.barcode)}</span>` : ''}
                </div>
                <button type="button" class="qs-trash-btn" onclick="qp_removeItem(${idx})" title="Remove">
                    <i class="fas fa-trash-alt"></i>
                </button>
            </div>

            <!-- Mid Row: Pack Size, Qty Badge, Total -->
            <div class="qs-card-mid-row" style="flex-wrap: wrap; gap: 4px;">
                <div class="qs-card-mid-left" style="flex-wrap: wrap;">
                    <span style="color:#059669; font-weight:700;">1 CTN = ${upc} pcs</span>
                    <span class="qs-pcs-badge" id="qp_pcs_badge_${idx}" style="background:#ecfdf5; color:#065f46; border:1px solid #a7f3d0;">= ${paidPcs + freeQty} pcs</span>
                </div>
                <div class="qs-card-price-total" id="qp_line_total_${idx}" style="color: #059669;">৳ ${formatBD(lineTotal)}</div>
            </div>

            <!-- Price Row: Cost, Sale, MRP -->
            <div class="qp-price-grid">
                <div class="qp-price-field">
                    <label class="qp-price-label">COST (৳)</label>
                    <input type="number" step="0.01" min="0" class="qp-price-input" value="${unitCost.toFixed(2)}" oninput="qp_updateCost(${idx}, this.value)" aria-label="Cost Price">
                </div>
                <div class="qp-price-field">
                    <label class="qp-price-label">SALE (৳)</label>
                    <input type="number" step="0.01" min="0" class="qp-price-input" value="${salePrice.toFixed(2)}" oninput="qp_updateSalePrice(${idx}, this.value)" aria-label="Sale Price">
                </div>
                <div class="qp-price-field">
                    <label class="qp-price-label">MRP (৳)</label>
                    <input type="number" step="0.01" min="0" class="qp-price-input" value="${mrpPrice.toFixed(2)}" oninput="qp_updateMrpPrice(${idx}, this.value)" aria-label="MRP Price">
                </div>
            </div>

            <!-- Batch & Expiry Inputs -->
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px;">
                <div>
                    <label style="display:block; font-size:0.68rem; font-weight:700; color:#64748b; margin-bottom:2px;">BATCH NO</label>
                    <input type="text" value="${escapeHtml(item.batch || '')}" placeholder="Batch..." onchange="qp_updateBatch(${idx}, this.value)" style="width:100%; height:28px; font-size:0.78rem; padding:0 8px; border:1px solid #cbd5e1; border-radius:6px; box-sizing:border-box;">
                </div>
                <div>
                    <label style="display:block; font-size:0.68rem; font-weight:700; color:#64748b; margin-bottom:2px;">EXPIRY DATE</label>
                    <input type="date" value="${item.expiry || ''}" onchange="qp_updateExpiry(${idx}, this.value)" style="width:100%; height:28px; font-size:0.78rem; padding:0 6px; border:1px solid #cbd5e1; border-radius:6px; box-sizing:border-box;">
                </div>
            </div>

            <!-- Screenshot-Style Box / Pata / Pcs Unit Selector & Stepper Row -->
            <div class="unit-pill-stepper-row">
                <div class="unit-pill-group" role="tablist" aria-label="Unit type">
                    <button type="button" class="unit-pill-btn ${mode === 'box' ? 'active' : ''}" onclick="setQpUnitMode(${idx}, 'box')">${labels.box}</button>
                    <button type="button" class="unit-pill-btn ${mode === 'pata' ? 'active' : ''}" onclick="setQpUnitMode(${idx}, 'pata')">${labels.pata}</button>
                    <button type="button" class="unit-pill-btn ${mode === 'pcs' ? 'active' : ''}" onclick="setQpUnitMode(${idx}, 'pcs')">${labels.pcs}</button>
                </div>
                <div class="unit-price-meta">
                    <div class="unit-price-value" id="qp_unit_rate_${idx}">৳${formatCartUnitRate(unitRate)}</div>
                    <div class="unit-price-label">${perUnitLabel}</div>
                </div>
                <div class="unit-circle-stepper">
                    <button type="button" class="unit-circle-btn minus" onclick="stepQpUnitQty(${idx}, -1)" aria-label="Decrease Quantity">−</button>
                    <input type="number" class="unit-circle-input" value="${activeQty}" min="0" inputmode="numeric" pattern="[0-9]*" oninput="updateQpUnitQty(${idx}, this.value, true)" onchange="qp_renderCart()">
                    <button type="button" class="unit-circle-btn plus" onclick="stepQpUnitQty(${idx}, 1)" aria-label="Increase Quantity">+</button>
                </div>
            </div>
        </div>`;
    }).join('');

    qp_calculateTotals();
};

window.qp_calculateTotals = function() {
    let totalCtn = 0;
    let totalPata = 0;
    let totalPcs = 0;
    let grandTotal = 0;

    qp_cart.forEach(item => {
        const upc = Math.max(1, parseInt(item.packSize) || 1);
        const paidPcs = computeCartPaidPcs(item, upc, true);
        const freePcs = parseInt(item.freeQty) || 0;
        totalCtn += (parseInt(item.ctnQty) || 0);
        totalPata += (parseInt(item.pataQty) || 0);
        totalPcs += (paidPcs + freePcs);
        grandTotal += Math.round(paidPcs * (parseFloat(item.unitCost) || 0));
    });

    const ctnSummaryEl = document.getElementById('qp_summary_ctn');
    if (ctnSummaryEl) {
        ctnSummaryEl.value = totalPata > 0
            ? `${formatBD(totalCtn)} CTN / ${formatBD(totalPata)} Pata`
            : `${formatBD(totalCtn)} CTN`;
    }
    const pcsSummaryEl = document.getElementById('qp_summary_pcs');
    if (pcsSummaryEl) pcsSummaryEl.value = `${formatBD(totalPcs)} pcs`;

    const totalTextEl = document.getElementById('qp_total_text');
    if (totalTextEl) totalTextEl.textContent = formatBD(grandTotal);

    const paidInp = document.getElementById('qp_paid_amount');
    const paidVal = parseFloat(paidInp?.value) || 0;
    const dueEl = document.getElementById('qp_due_amount');
    if (dueEl) dueEl.value = String(Math.max(0, grandTotal - paidVal));
};

window.qp_fullPaid = function() {
    let grandTotal = 0;
    qp_cart.forEach(item => {
        const upc = Math.max(1, parseInt(item.packSize) || 1);
        const paidPcs = computeCartPaidPcs(item, upc, true);
        grandTotal += Math.round(paidPcs * (parseFloat(item.unitCost) || 0));
    });
    const paidInp = document.getElementById('qp_paid_amount');
    if (paidInp) paidInp.value = grandTotal;
    qp_calculateTotals();
};

let isQpProcessing = false;

window.qp_submit = function() {
    if (isQpProcessing) {
        console.warn("Purchase is already being processed. Ignoring multiple clicks.");
        return;
    }
    if (!qp_cart.length) {
        return showAlertModal("Validation", "Please add at least one product to this purchase before saving.");
    }

    const whId = document.getElementById('qp_warehouse_select')?.value;
    if (!whId) {
        return showAlertModal("Validation", "Please select a Destination Warehouse.");
    }

    const suppId = document.getElementById('qp_supplier_select')?.value;
    if (!suppId) {
        return showAlertModal("Validation", "Please select a Supplier for this purchase inbound.");
    }

    const pDate = document.getElementById('qp_purchase_date')?.value || new Date().toISOString().split('T')[0];
    const invoiceNo = document.getElementById('qp_invoice_no')?.value?.trim();

    const submitBtn = document.getElementById('qp_btn_submit');
    const origHtml = submitBtn ? submitBtn.innerHTML : '';

    isQpProcessing = true;
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
    }

    const payload = {
        warehouseId: whId,
        supplierId: suppId,
        date: pDate,
        invoiceNo: invoiceNo,
        items: qp_cart.map(i => ({
            id: i.id,
            name: i.name,
            batch: i.batch,
            expiry: i.expiry,
            qty: i.paidQty,
            freeQty: i.freeQty,
            price: i.unitCost,
            salePrice: i.salePrice,
            mrpPrice: i.mrpPrice,
            total: i.total
        }))
    };

    google.script.run
        .withSuccessHandler(res => {
            isQpProcessing = false;
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = origHtml || 'CONFIRM & RECEIVE';
            }
            if (res && res.success) {
                const formCont = document.getElementById('qp_form_container');
                const succScreen = document.getElementById('qp_success_screen');
                const poNoEl = document.getElementById('qp_success_po_no');
                if (poNoEl) poNoEl.textContent = res.purchaseId || invoiceNo || 'PO-' + Date.now().toString().slice(-4);
                if (formCont) formCont.style.display = 'none';
                if (succScreen) succScreen.style.display = 'flex';

                loadPurchasesData();
                if (window.loadDashboardData) loadDashboardData();
                if (window.loadWarehouseInfoData) loadWarehouseInfoData();
                if (window.loadInventoryData) loadInventoryData();
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to process purchase entry.");
            }
        })
        .withFailureHandler(err => {
            isQpProcessing = false;
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = origHtml || 'CONFIRM & RECEIVE';
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to record purchase.");
        })
        .createBulkPurchase(payload);
};

// PURCHASES & NEW PURCHASE INBOUND SECTION
window.focusNewPurchaseForm = function() {
    const card = document.getElementById('newPurchaseCard');
    if (card) {
        card.scrollIntoView({ behavior: 'smooth' });
    }
    const inp = document.getElementById('purch_search_input');
    if (inp) inp.focus();
};

window.resetInboundPurchaseForm = function() {
    const pInp = document.getElementById('purch_search_input');
    if (pInp) pInp.value = '';
    const pId = document.getElementById('purch_selected_prod_id');
    if (pId) pId.value = '';
    const bInp = document.getElementById('purch_item_batch');
    if (bInp) bInp.value = '';
    const expInp = document.getElementById('purch_item_expiry');
    if (expInp) expInp.value = '';
    const qInp = document.getElementById('purch_item_qty');
    if (qInp) qInp.value = '';
    const fInp = document.getElementById('purch_item_free');
    if (fInp) fInp.value = '0';
    const cInp = document.getElementById('purch_item_cost');
    if (cInp) cInp.value = '';
    const sInp = document.getElementById('purch_item_sale');
    if (sInp) sInp.value = '';
    const mInp = document.getElementById('purch_item_mrp');
    if (mInp) mInp.value = '';
    const tInp = document.getElementById('purch_item_total');
    if (tInp) tInp.value = '';
    const txInp = document.getElementById('purch_item_tax');
    if (txInp) txInp.value = '0';
    const nInp = document.getElementById('purch_item_net');
    if (nInp) nInp.value = '';
    const dd = document.getElementById('purch_search_dropdown');
    if (dd) dd.style.display = 'none';
};

window.filterInboundProducts = function(val) {
    const dd = document.getElementById('purch_search_dropdown');
    if (!dd) return;
    if (!val || val.trim().length === 0) {
        dd.style.display = 'none';
        return;
    }
    const q = val.toLowerCase().trim();
    const prods = (allProducts && allProducts.length) ? allProducts : qp_master_products;
    const matches = prods.filter(p => 
        (p.Product_Name && p.Product_Name.toLowerCase().includes(q)) || 
        (p.Product_ID && p.Product_ID.toLowerCase().includes(q)) ||
        (p.Barcode && String(p.Barcode).toLowerCase().includes(q))
    );

    if (matches.length) {
        dd.innerHTML = matches.map(p => `
            <div class="qp-drop-item" style="padding:10px 14px; border-bottom:1px solid #f1f5f9; cursor:pointer;" onclick="selectInboundProduct('${p.Product_ID}')">
                <div style="font-weight:700; color:#1e293b;">${p.Product_Name}</div>
                <div style="font-size:0.78rem; color:#64748b; display:flex; justify-content:space-between; margin-top:2px;">
                    <span>ID: ${p.Product_ID}</span>
                    <span>Cost: ৳${formatBD(p.Unit_Price || 0)} | Sale: ৳${formatBD(p.Sale_Price || 0)}</span>
                </div>
            </div>`).join('');
        dd.style.display = 'block';
    } else {
        dd.innerHTML = '<div style="padding:12px; color:#94a3b8; text-align:center;">No matching products found</div>';
        dd.style.display = 'block';
    }
};

window.selectInboundProduct = function(productId) {
    const prods = (allProducts && allProducts.length) ? allProducts : qp_master_products;
    const p = prods.find(item => item.Product_ID === productId) || productMap[productId];
    if (!p) return;

    const pInp = document.getElementById('purch_search_input');
    if (pInp) pInp.value = `${p.Product_Name} (${p.Product_ID})`;
    const pId = document.getElementById('purch_selected_prod_id');
    if (pId) pId.value = p.Product_ID;

    const bInp = document.getElementById('purch_item_batch');
    if (bInp && !bInp.value) {
        bInp.value = `BT-${Date.now().toString().slice(-4)}`;
    }

    const cInp = document.getElementById('purch_item_cost');
    if (cInp) cInp.value = p.Unit_Price || 0;
    const sInp = document.getElementById('purch_item_sale');
    if (sInp) sInp.value = p.Sale_Price || 0;
    const mInp = document.getElementById('purch_item_mrp');
    if (mInp) mInp.value = p.MRP_Price || (p.Sale_Price ? Math.round(p.Sale_Price * 1.1) : 0);

    const qInp = document.getElementById('purch_item_qty');
    if (qInp && (!qInp.value || qInp.value === '0')) qInp.value = '1';

    const dd = document.getElementById('purch_search_dropdown');
    if (dd) dd.style.display = 'none';

    calculateInboundLineTotal();
    if (qInp) qInp.focus();
};

window.calculateInboundLineTotal = function() {
    const qty = parseFloat(document.getElementById('purch_item_qty')?.value) || 0;
    const cost = parseFloat(document.getElementById('purch_item_cost')?.value) || 0;
    const tax = parseFloat(document.getElementById('purch_item_tax')?.value) || 0;

    const lineTotal = qty * cost;
    const netTotal = lineTotal + (lineTotal * (tax / 100));

    const totEl = document.getElementById('purch_item_total');
    if (totEl) totEl.value = lineTotal.toFixed(2);
    const netEl = document.getElementById('purch_item_net');
    if (netEl) netEl.value = netTotal.toFixed(2);
};

window.addInboundLineItem = function() {
    const prodId = document.getElementById('purch_selected_prod_id')?.value;
    const prodInput = document.getElementById('purch_search_input')?.value?.trim();
    if (!prodId || !prodInput) {
        return showAlertModal("Validation", "Please select a product from the list.");
    }

    const qty = parseFloat(document.getElementById('purch_item_qty')?.value) || 0;
    if (qty <= 0) {
        return showAlertModal("Validation", "Please enter a valid purchase quantity greater than 0.");
    }

    const freeQty = parseFloat(document.getElementById('purch_item_free')?.value) || 0;
    const cost = parseFloat(document.getElementById('purch_item_cost')?.value) || 0;
    const sale = parseFloat(document.getElementById('purch_item_sale')?.value) || 0;
    const mrp = parseFloat(document.getElementById('purch_item_mrp')?.value) || 0;
    const batch = document.getElementById('purch_item_batch')?.value?.trim() || `BT-${Date.now().toString().slice(-4)}`;
    const expiry = document.getElementById('purch_item_expiry')?.value || null;

    const prods = (allProducts && allProducts.length) ? allProducts : qp_master_products;
    const p = prods.find(item => item.Product_ID === prodId) || productMap[prodId] || { Product_Name: prodInput };

    inboundPurchaseItems.push({
        id: prodId,
        name: p.Product_Name || prodInput,
        batch: batch,
        expiry: expiry,
        qty: qty,
        freeQty: freeQty,
        price: cost,
        salePrice: sale,
        mrpPrice: mrp,
        total: qty * cost
    });

    renderInboundItemsTable();
    resetInboundPurchaseForm();
};

window.renderInboundItemsTable = function() {
    const tbody = document.getElementById('inboundItemsTableBody');
    if (!tbody) return;

    if (!inboundPurchaseItems.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="11" class="text-center" style="color:#94a3b8; padding:20px;">
                    <i class="fas fa-shopping-basket" style="margin-right:6px;"></i> No products added to this purchase yet. Select a product above and click "Add".
                </td>
            </tr>`;
        updateInboundTotals();
        return;
    }

    tbody.innerHTML = inboundPurchaseItems.map((item, idx) => `
        <tr>
            <td style="font-weight:700;">${idx + 1}</td>
            <td>
                <strong>${item.name}</strong><br>
                <small style="color:#64748b;">Code: ${item.id}</small>
            </td>
            <td><span class="badge badge-info">${item.batch}</span></td>
            <td>${item.expiry || '-'}</td>
            <td style="text-align:center; font-weight:700;">
                <input type="number" min="1" value="${item.qty}" style="width:65px; text-align:center; padding:3px 6px; border:1px solid #cbd5e1; border-radius:6px;" onchange="updateInboundItemQty(${idx}, this.value)">
            </td>
            <td style="text-align:center; color:#64748b;">${item.freeQty || 0}</td>
            <td style="text-align:right;">৳ ${formatBD(item.price, 2)}</td>
            <td style="text-align:right;">৳ ${formatBD(item.salePrice, 2)}</td>
            <td style="text-align:right;">৳ ${formatBD(item.mrpPrice, 2)}</td>
            <td style="text-align:right; font-weight:800; color:#10b981;">৳ ${formatBD(item.total, 2)}</td>
            <td style="text-align:center;">
                <button type="button" class="btn-icon btn-delete" title="Remove Item" onclick="removeInboundItem(${idx})">
                    <i class="fas fa-times"></i>
                </button>
            </td>
        </tr>`).join('');

    updateInboundTotals();
};

window.updateInboundItemQty = function(idx, val) {
    const q = parseFloat(val) || 1;
    if (inboundPurchaseItems[idx]) {
        inboundPurchaseItems[idx].qty = Math.max(1, q);
        inboundPurchaseItems[idx].total = inboundPurchaseItems[idx].qty * inboundPurchaseItems[idx].price;
        renderInboundItemsTable();
    }
};

window.removeInboundItem = function(idx) {
    inboundPurchaseItems.splice(idx, 1);
    renderInboundItemsTable();
};

window.clearInboundItems = function() {
    if (inboundPurchaseItems.length && !confirm("Are you sure you want to clear all added purchase items?")) {
        return;
    }
    inboundPurchaseItems = [];
    renderInboundItemsTable();
};

function updateInboundTotals() {
    const totalItems = inboundPurchaseItems.length;
    const totalQty = inboundPurchaseItems.reduce((acc, i) => acc + (parseFloat(i.qty) || 0) + (parseFloat(i.freeQty) || 0), 0);
    const grandTotal = inboundPurchaseItems.reduce((acc, i) => acc + (parseFloat(i.total) || 0), 0);

    const itemsEl = document.getElementById('inboundTotalItemsCount');
    if (itemsEl) itemsEl.textContent = totalItems;
    const qtyEl = document.getElementById('inboundTotalQuantityCount');
    if (qtyEl) qtyEl.textContent = totalQty;
    const totalEl = document.getElementById('inboundGrandTotalText');
    if (totalEl) totalEl.textContent = '৳ ' + formatBD(grandTotal, 2);
}

let isInboundPurchaseProcessing = false;

window.submitInboundPurchase = function() {
    if (isInboundPurchaseProcessing) {
        console.warn("Inbound purchase is currently being processed. Ignoring multiple clicks.");
        return;
    }
    if (!inboundPurchaseItems.length) {
        return showAlertModal("Validation", "Cannot submit an empty purchase. Add at least one product item.");
    }

    const whId = document.getElementById('p_purch_warehouse')?.value || 'W001';
    const suppId = document.getElementById('p_purch_supplier')?.value;
    if (!suppId) {
        return showAlertModal("Validation", "Please select a Supplier for this purchase inbound.");
    }

    const dateVal = document.getElementById('p_purch_date')?.value || new Date().toISOString().split('T')[0];

    const payload = {
        warehouseId: whId,
        supplierId: suppId,
        date: dateVal,
        items: inboundPurchaseItems
    };

    const submitBtn = document.getElementById('btnSubmitInboundPurchase');
    const origHtml = submitBtn ? submitBtn.innerHTML : '';

    const unlockInboundBtn = () => {
        isInboundPurchaseProcessing = false;
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = origHtml || '<i class="fas fa-check-circle"></i> Complete Purchase & Receive Stock';
        }
    };

    isInboundPurchaseProcessing = true;
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
    }

    google.script.run
        .withSuccessHandler(res => {
            unlockInboundBtn();
            if (res && res.success) {
                showAlertModal("Purchase Inbound Saved", `Purchase order ${res.purchaseId} recorded successfully! Stock has been updated in warehouse ${whId}.`);
                inboundPurchaseItems = [];
                renderInboundItemsTable();
                resetInboundPurchaseForm();
                loadPurchasesData();
                if (window.loadDashboardData) loadDashboardData();
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to process purchase entry.");
            }
        })
        .withFailureHandler(err => {
            unlockInboundBtn();
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to record inbound purchase.");
        })
        .createBulkPurchase(payload);
};

window.filterPurchasesHistory = function(val) {
    purchasesHistoryFilter = (val || '').toLowerCase().trim();
    purchPage = 1;
    renderPurchasesTable();
};

// PURCHASES TABLE
window.loadPurchasesData = function() {
    const pDate = document.getElementById('p_purch_date');
    if (pDate && !pDate.value) {
        pDate.value = new Date().toISOString().split('T')[0];
    }

    // Ensure warehouses and suppliers are loaded in the selects
    google.script.run.withSuccessHandler(data => {
        warehouseList = data || [];
        const pPurchWhSel = document.getElementById('p_purch_warehouse');
        if (pPurchWhSel && !pPurchWhSel.children.length) {
            pPurchWhSel.innerHTML = warehouseList.map(w => `<option value="${w.Warehouse_ID}">${w.Warehouse_Name}</option>`).join('');
        }
    }).getWarehouses();

    google.script.run.withSuccessHandler(data => {
        (data || []).forEach(s => supplierMap[s.Supplier_ID] = s.Supplier_Name);
        const pPurchSupp = document.getElementById('p_purch_supplier');
        if (pPurchSupp && (!pPurchSupp.children.length || pPurchSupp.children.length <= 1)) {
            pPurchSupp.innerHTML = '<option value="">Select Supplier</option>' + 
                (data || []).map(s => `<option value="${s.Supplier_ID}">${s.Supplier_Name}</option>`).join('');
        }
    }).getData('Suppliers');

    google.script.run.withSuccessHandler(prods => {
        allProducts = prods || [];
        qp_master_products = prods || [];
        (prods || []).forEach(p => productMap[p.Product_ID] = p);
    }).getData('Products');

    renderInboundItemsTable();

    google.script.run.withSuccessHandler(purchases => {
        allPurchases = purchases || [];
        purchPage = 1;
        renderPurchasesTable();
    }).getData('Transactions_Purchase');
};

window.renderPurchasesTable = function() {
    const tbody = document.getElementById('purchaseTableBody');
    if (!tbody) return;
    if (!allPurchases.length) {
        tbody.innerHTML = '<tr><td colspan="12" class="text-center">No purchases recorded.</td></tr>';
        return;
    }

    const filtered = purchasesHistoryFilter ? allPurchases.filter(p => {
        const q = purchasesHistoryFilter;
        const pName = (productMap[p.Product_ID]?.Product_Name || p.Product_ID || '').toLowerCase();
        const sName = (supplierMap[p.Supplier_ID] || p.Supplier_ID || '').toLowerCase();
        const pId = (p.Purchase_ID || '').toLowerCase();
        const bNo = (p.Batch_No || '').toLowerCase();
        return pName.includes(q) || sName.includes(q) || pId.includes(q) || bNo.includes(q);
    }) : allPurchases;

    if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="12" class="text-center">No matching purchase records found.</td></tr>';
        return;
    }

    const rev = [...filtered].reverse();
    const maxPage = Math.max(1, Math.ceil(rev.length / rowsPerPage));
    if (purchPage > maxPage) purchPage = maxPage;
    if (purchPage < 1) purchPage = 1;

    const items = rev.slice((purchPage - 1) * rowsPerPage, purchPage * rowsPerPage);
    tbody.innerHTML = items.map(p => `
        <tr>
            <td>${p.Date ? String(p.Date).split('T')[0] : ''}</td>
            <td><strong>${p.Purchase_ID}</strong></td>
            <td>${supplierMap[p.Supplier_ID] || p.Supplier_ID || 'N/A'}</td>
            <td><code>${p.Product_ID}</code></td>
            <td><strong>${productMap[p.Product_ID]?.Product_Name || p.Product_ID}</strong></td>
            <td><span class="badge badge-info">${p.Batch_No || '-'}</span></td>
            <td style="text-align:center;">0</td>
            <td style="text-align:center; font-weight:700;">${p.Quantity}</td>
            <td>৳ ${formatBD(p.Unit_Price || 0)}</td>
            <td>৳ ${formatBD(p.Sale_Price || 0)}</td>
            <td>৳ ${formatBD(p.MRP_Price || 0)}</td>
            <td><strong>৳ ${formatBD(p.Total || 0)}</strong></td>
        </tr>`).join('');

    const pageInfo = document.getElementById('purchPaginationInfo');
    if (pageInfo) {
        pageInfo.textContent = `Showing ${(purchPage - 1) * rowsPerPage + 1} - ${Math.min(purchPage * rowsPerPage, rev.length)} of ${rev.length} records (Page ${purchPage} of ${maxPage})`;
    }
};

window.changePurchPage = function(dir) { purchPage += dir; renderPurchasesTable(); };

// INVENTORY STOCK LEVELS & MATRIX
let inventoryWarehouses = [];
let inventoryMatrixData = [];
let filteredInventoryMatrix = [];
let pageTrf_availableBatches = [];

window.switchInvSubTab = function(tabName) {
    const matrixArea = document.getElementById('invSubTabMatrixArea');
    const trfArea = document.getElementById('invSubTabTransfersArea');
    const btnMatrix = document.getElementById('tabBtnInvMatrix');
    const btnTrf = document.getElementById('tabBtnInvTransfers');

    if (tabName === 'transfers') {
        if (matrixArea) matrixArea.style.display = 'none';
        if (trfArea) trfArea.style.display = 'block';
        if (btnMatrix) {
            btnMatrix.classList.remove('btn-primary');
            btnMatrix.classList.add('btn-secondary');
        }
        if (btnTrf) {
            btnTrf.classList.remove('btn-secondary');
            btnTrf.classList.add('btn-primary');
        }
        initPageTransferForm();
        loadRecentTransfersList();
    } else {
        if (matrixArea) matrixArea.style.display = 'block';
        if (trfArea) trfArea.style.display = 'none';
        if (btnMatrix) {
            btnMatrix.classList.remove('btn-secondary');
            btnMatrix.classList.add('btn-primary');
        }
        if (btnTrf) {
            btnTrf.classList.remove('btn-primary');
            btnTrf.classList.add('btn-secondary');
        }
    }
};

window.loadInventoryData = function() {
    const tbody = document.getElementById('inventoryTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="10" class="text-center" style="padding: 20px;"><i class="fas fa-spinner fa-spin"></i> Loading live warehouse stock...</td></tr>';

    google.script.run
        .withSuccessHandler(res => {
            if (res && res.success) {
                inventoryWarehouses = res.warehouses || [];
                warehouseList = inventoryWarehouses;
                inventoryMatrixData = res.matrix || [];
                filteredInventoryMatrix = [...inventoryMatrixData];
                inventoryPage = 1;

                populateInventoryFilterDropdowns();
                renderInventoryMatrixTable();

                if (typeof loadRecentTransfersList === 'function') {
                    loadRecentTransfersList();
                }
            } else {
                if (tbody) tbody.innerHTML = '<tr><td colspan="10" class="text-center" style="padding: 20px; color:#ef4444;">Failed to load warehouse stock data.</td></tr>';
            }
        })
        .withFailureHandler(err => {
            if (tbody) tbody.innerHTML = `<tr><td colspan="10" class="text-center" style="padding: 20px; color:#ef4444;">Error: ${escapeHtml((err && err.message) || 'Failed to load inventory.')}</td></tr>`;
        })
        .getInventoryMatrix();
};

function populateInventoryFilterDropdowns() {
    const catSel = document.getElementById('invFilterCategory');
    const brandSel = document.getElementById('invFilterBrand');

    if (catSel && (!catSel.children.length || catSel.children.length <= 1)) {
        const uniqueCats = Array.from(new Set(inventoryMatrixData.map(p => p.Category_Name).filter(Boolean)));
        catSel.innerHTML = '<option value="">All Categories</option>' + uniqueCats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    }

    if (brandSel && (!brandSel.children.length || brandSel.children.length <= 1)) {
        const uniqueBrands = Array.from(new Set(inventoryMatrixData.map(p => p.Brand_Name).filter(Boolean)));
        brandSel.innerHTML = '<option value="">All Brands</option>' + uniqueBrands.map(b => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
    }
}

window.renderStockCtnPcsCell = function(qty, upc, isTotal = false) {
    qty = parseFloat(qty) || 0;
    upc = parseInt(upc) || 1;
    if (qty === 0) {
        return `<span class="inv-stock-zero">0</span>`;
    }
    const ctn = Math.floor(qty / upc);
    const remPcs = Math.round(qty % upc);

    let mainLine = '';
    if (upc > 1) {
        if (ctn > 0 && remPcs > 0) {
            mainLine = `<span class="inv-stock-ctn-num">${formatBD(ctn)}</span> <span class="inv-stock-unit-label ${isTotal ? 'is-total' : ''}">CTN</span> <span class="inv-stock-plus">+</span> <span class="inv-stock-pcs-num">${formatBD(remPcs)}</span> <span class="inv-stock-unit-label ${isTotal ? 'is-total' : ''}">pcs</span>`;
        } else if (ctn > 0) {
            mainLine = `<span class="inv-stock-ctn-num">${formatBD(ctn)}</span> <span class="inv-stock-unit-label ${isTotal ? 'is-total' : ''}">CTN</span>`;
        } else {
            mainLine = `<span class="inv-stock-pcs-num">${formatBD(remPcs)}</span> <span class="inv-stock-unit-label ${isTotal ? 'is-total' : ''}">pcs</span>`;
        }
    } else {
        mainLine = `<span class="inv-stock-pcs-num">${formatBD(qty)}</span> <span class="inv-stock-unit-label ${isTotal ? 'is-total' : ''}">pcs</span>`;
    }

    if (isTotal) {
        return `
            <div class="inv-stock-total-main">${mainLine}</div>
            <div class="inv-stock-total-sub">(${formatBD(qty)} pcs)</div>
        `;
    }

    return `
        <div class="inv-stock-cell-main">${mainLine}</div>
        <div class="inv-stock-cell-sub">(${formatBD(qty)} pcs)</div>
    `;
};

let inventoryPage = 1;
const inventoryRowsPerPage = 10;

window.renderInventoryMatrixTable = function() {
    const thead = document.getElementById('inventoryTableHead');
    if (thead) {
        thead.innerHTML = `<tr>
            <th style="width: 80px;">ID</th>
            <th>Product Name</th>
            ${inventoryWarehouses.map(w => `<th style="text-align:center;">${escapeHtml(w.Warehouse_Name)}<div class="inv-th-sub">CTN / PCS</div></th>`).join('')}
            <th style="text-align:center;">Total Stock<div class="inv-th-sub is-total">CTN / PCS</div></th>
            <th style="text-align:center;">Status</th>
            <th style="text-align:center; width: 100px;">Action</th>
        </tr>`;
    }

    const tbody = document.getElementById('inventoryTableBody');
    if (!tbody) return;

    const total = filteredInventoryMatrix.length;
    if (!total) {
        tbody.innerHTML = `<tr><td colspan="${inventoryWarehouses.length + 5}" class="text-center" style="padding: 25px; color: var(--text-muted);">No products found matching filters.</td></tr>`;
        updateInventoryPagination(0);
        return;
    }

    const totalPages = Math.ceil(total / inventoryRowsPerPage) || 1;
    if (inventoryPage > totalPages) inventoryPage = totalPages;
    if (inventoryPage < 1) inventoryPage = 1;

    const startIdx = (inventoryPage - 1) * inventoryRowsPerPage;
    const pagedItems = filteredInventoryMatrix.slice(startIdx, startIdx + inventoryRowsPerPage);

    tbody.innerHTML = pagedItems.map((p, idx) => {
        const totalStock = parseFloat(p.Stock) || 0;
        const upc = parseInt(p.UPC || p.upc) || 1;
        const rowClass = (idx % 2 === 0) ? 'inv-row-odd' : 'inv-row-even';
        return `
        <tr class="${rowClass}">
            <td><strong class="inv-cell-id">${escapeHtml(p.Product_ID)}</strong></td>
            <td>
                <div class="inv-product-name">${escapeHtml(p.Product_Name)}</div>
                <div class="inv-product-meta">
                    ${p.Category_Name ? `<span>${escapeHtml(p.Category_Name)}</span>` : ''}
                    ${p.Brand_Name ? `<span>• ${escapeHtml(p.Brand_Name)}</span>` : ''}
                    <span class="inv-pack-badge">1 CTN = ${upc} pcs</span>
                </div>
            </td>
            ${inventoryWarehouses.map(w => {
                const whStk = (p.Warehouse_Stock && p.Warehouse_Stock[w.Warehouse_ID] !== undefined) ? p.Warehouse_Stock[w.Warehouse_ID] : 0;
                return `<td style="text-align:center; vertical-align:middle; padding: 10px 8px;">
                    ${renderStockCtnPcsCell(whStk, upc, false)}
                </td>`;
            }).join('')}
            <td style="text-align:center; vertical-align:middle; padding: 10px 8px;">
                ${renderStockCtnPcsCell(totalStock, upc, true)}
            </td>
            <td style="text-align:center; vertical-align:middle;"><span class="badge ${totalStock <= 10 ? 'badge-low' : 'badge-ok'}">${totalStock <= 10 ? 'Low' : 'In Stock'}</span></td>
            <td style="text-align:center; vertical-align:middle; white-space: nowrap;">
                <div style="display: inline-flex; gap: 4px; justify-content: center;">
                    <button type="button" class="btn btn-sm btn-outline-primary" onclick="quickTransferForProduct('${p.Product_ID}', '${escapeHtml(p.Product_Name.replace(/'/g, "\\'"))}')" style="padding: 4px 8px; font-size: 0.75rem; border-radius: 6px; font-weight: 700; display: inline-flex; align-items: center; gap: 3px;" title="Transfer between warehouses">
                        <i class="fas fa-exchange-alt"></i> Transfer
                    </button>
                    <button type="button" class="btn btn-sm btn-outline-secondary" onclick="openStockAdjustModal('${p.Product_ID}')" style="padding: 4px 8px; font-size: 0.75rem; border-radius: 6px; font-weight: 700; display: inline-flex; align-items: center; gap: 3px;" title="Adjust warehouse stock">
                        <i class="fas fa-sliders-h"></i> Adjust
                    </button>
                </div>
            </td>
        </tr>`;
    }).join('');

    updateInventoryPagination(total);
};

window.updateInventoryPagination = function(total) {
    const totalPages = Math.ceil(total / inventoryRowsPerPage) || 1;
    const start = total === 0 ? 0 : (inventoryPage - 1) * inventoryRowsPerPage + 1;
    const end = Math.min(inventoryPage * inventoryRowsPerPage, total);

    const startEl = document.getElementById('invStartRange');
    const endEl = document.getElementById('invEndRange');
    const totalEl = document.getElementById('invTotalItems');
    const curPageEl = document.getElementById('invCurrentPage');
    const totalPagesEl = document.getElementById('invTotalPages');
    const prevBtn = document.getElementById('invPrevBtn');
    const nextBtn = document.getElementById('invNextBtn');

    if (startEl) startEl.textContent = start;
    if (endEl) endEl.textContent = end;
    if (totalEl) totalEl.textContent = total;
    if (curPageEl) curPageEl.textContent = total === 0 ? 0 : inventoryPage;
    if (totalPagesEl) totalPagesEl.textContent = totalPages;
    if (prevBtn) prevBtn.disabled = inventoryPage <= 1 || total === 0;
    if (nextBtn) nextBtn.disabled = inventoryPage >= totalPages || total === 0;
};

window.changeInventoryPage = function(dir) {
    const total = filteredInventoryMatrix.length;
    const totalPages = Math.ceil(total / inventoryRowsPerPage) || 1;
    const newPage = inventoryPage + dir;
    if (newPage >= 1 && newPage <= totalPages) {
        inventoryPage = newPage;
        renderInventoryMatrixTable();
        const tableCard = document.querySelector('#invSubTabMatrixArea .chart-card');
        if (tableCard) {
            tableCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }
};

window.handleInventoryFilters = function() {
    const q = (document.getElementById('invSearchName')?.value || '').toLowerCase().trim();
    const cat = document.getElementById('invFilterCategory')?.value || '';
    const brand = document.getElementById('invFilterBrand')?.value || '';

    filteredInventoryMatrix = inventoryMatrixData.filter(p => {
        const matchesQ = !q || p.Product_Name.toLowerCase().includes(q) || p.Product_ID.toLowerCase().includes(q);
        const matchesCat = !cat || p.Category_Name === cat || p.Category_ID === cat;
        const matchesBrand = !brand || p.Brand_Name === brand || p.Brand_ID === brand;
        return matchesQ && matchesCat && matchesBrand;
    });

    inventoryPage = 1;
    renderInventoryMatrixTable();
};

window.resetInvFilters = function() {
    const inp = document.getElementById('invSearchName');
    if (inp) inp.value = '';
    const cat = document.getElementById('invFilterCategory');
    if (cat) cat.value = '';
    const brand = document.getElementById('invFilterBrand');
    if (brand) brand.value = '';
    inventoryPage = 1;
    handleInventoryFilters();
};

// QUICK TRANSFER ACTION FOR TABLE ROWS
window.quickTransferForProduct = function(productId, productName) {
    openTransferModal(productId, productName);
};

// STOCK TRANSFER MODAL LOGIC
window.openTransferModal = function(preselectProdId = null, preselectProdName = null) {
    const s = document.getElementById('trf_source');
    const d = document.getElementById('trf_dest');

    const ensureWarehouses = (cb) => {
        if (inventoryWarehouses && inventoryWarehouses.length) {
            cb(inventoryWarehouses);
        } else {
            google.script.run.withSuccessHandler(wList => {
                inventoryWarehouses = wList || [];
                warehouseList = inventoryWarehouses;
                cb(inventoryWarehouses);
            }).getWarehouses();
        }
    };

    ensureWarehouses(whs => {
        const opts = '<option value="">Select Warehouse</option>' + (whs || []).map(w => `<option value="${w.Warehouse_ID}">${escapeHtml(w.Warehouse_Name)}</option>`).join('');
        if (s) s.innerHTML = opts;
        if (d) d.innerHTML = opts;

        // Reset inputs
        const searchInp = document.getElementById('trf_search_input');
        if (searchInp) {
            searchInp.value = '';
            searchInp.disabled = true;
            searchInp.placeholder = "Select Source warehouse first...";
        }
        const availInp = document.getElementById('trf_available');
        if (availInp) availInp.value = '';
        const qtyInp = document.getElementById('trf_qty');
        if (qtyInp) qtyInp.value = '';
        const noteInp = document.getElementById('trf_note');
        if (noteInp) noteInp.value = '';
        const idInp = document.getElementById('trf_selected_id');
        if (idInp) idInp.value = '';
        const batchInp = document.getElementById('trf_selected_batch');
        if (batchInp) batchInp.value = '';
        const dd = document.getElementById('trf_dropdown');
        if (dd) dd.style.display = 'none';

        // If preselected product is requested, pick warehouse where product has stock
        if (preselectProdId) {
            const prodRow = inventoryMatrixData.find(p => p.Product_ID === preselectProdId);
            if (prodRow && prodRow.Warehouse_Stock) {
                // Find warehouse with highest stock
                let bestWh = '';
                let maxStock = 0;
                for (const [wId, stk] of Object.entries(prodRow.Warehouse_Stock)) {
                    if (stk > maxStock) {
                        maxStock = stk;
                        bestWh = wId;
                    }
                }
                if (bestWh && s) {
                    s.value = bestWh;
                    onTrfSourceChange(() => {
                        trf_selectProductById(preselectProdId);
                    });
                }
            }
        }

        const m = document.getElementById('transferModal');
        if (m) m.style.display = 'flex';
    });
};

window.onTrfSourceChange = function(onLoadedCallback) {
    const src = document.getElementById('trf_source')?.value;
    const inp = document.getElementById('trf_search_input');
    const avail = document.getElementById('trf_available');
    const idInp = document.getElementById('trf_selected_id');
    const batchInp = document.getElementById('trf_selected_batch');
    const dd = document.getElementById('trf_dropdown');

    if (idInp) idInp.value = '';
    if (batchInp) batchInp.value = '';
    if (avail) avail.value = '';
    if (dd) dd.style.display = 'none';

    if (!src) {
        if (inp) {
            inp.value = '';
            inp.disabled = true;
            inp.placeholder = "Select Source warehouse first...";
        }
        return;
    }

    if (inp) {
        inp.disabled = true;
        inp.value = '';
        inp.placeholder = "Loading warehouse inventory...";
    }

    google.script.run
        .withSuccessHandler(data => {
            trf_availableBatches = (data || []).filter(b => (parseFloat(b.stock) || 0) > 0);
            if (inp) {
                inp.disabled = false;
                inp.placeholder = trf_availableBatches.length ? "Click or type to search products..." : "No available stock in this warehouse";
            }
            if (typeof onLoadedCallback === 'function') onLoadedCallback();
        })
        .withFailureHandler(() => {
            if (inp) {
                inp.disabled = false;
                inp.placeholder = "Failed to load products";
            }
        })
        .getBatchesForSale(src);
};

window.trf_showAllProducts = function() {
    trf_filterProducts(document.getElementById('trf_search_input')?.value || '');
};

window.trf_filterProducts = function(val) {
    const dd = document.getElementById('trf_dropdown');
    if (!dd) return;
    const q = (val || '').toLowerCase().trim();
    const matches = (trf_availableBatches || []).filter(b => !q || b.name.toLowerCase().includes(q) || b.id.toLowerCase().includes(q) || (b.batch && b.batch.toLowerCase().includes(q)));

    if (matches.length) {
        dd.innerHTML = matches.map(b => `
            <div onclick="trf_selectProductById('${escapeHtml(b.id)}', '${escapeHtml(b.batch || '')}')" style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; cursor: pointer; display: flex; justify-content: space-between; align-items: center; transition: background 0.15s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='white'">
                <div>
                    <strong style="color: #0f172a; font-size: 0.85rem;">${escapeHtml(b.name)}</strong>
                    <div style="font-size: 0.75rem; color: #64748b;">${escapeHtml(b.id)} ${b.batch ? '| Batch: ' + escapeHtml(b.batch) : ''}</div>
                </div>
                <span style="background: #ecfdf5; color: #059669; font-weight: 800; padding: 2px 8px; border-radius: 6px; font-size: 0.78rem;">
                    Stock: ${formatBD(b.stock)}
                </span>
            </div>`).join('');
        dd.style.display = 'block';
    } else {
        dd.innerHTML = `<div style="padding: 12px; color: #94a3b8; text-align: center; font-size: 0.82rem;">No stocked products found matching "${escapeHtml(val)}"</div>`;
        dd.style.display = 'block';
    }
};

window.trf_selectProductById = function(productId, batchNo = '') {
    const item = (trf_availableBatches || []).find(b => b.id === productId && (!batchNo || b.batch === batchNo)) || (trf_availableBatches || []).find(b => b.id === productId);
    if (!item) return;

    const inp = document.getElementById('trf_search_input');
    if (inp) inp.value = item.name;
    const idInp = document.getElementById('trf_selected_id');
    if (idInp) idInp.value = item.id;
    const batchInp = document.getElementById('trf_selected_batch');
    if (batchInp) batchInp.value = item.batch || 'BT-STOCK';
    const avail = document.getElementById('trf_available');
    if (avail) avail.value = item.stock;
    const qtyInp = document.getElementById('trf_qty');
    if (qtyInp) {
        qtyInp.max = item.stock;
        qtyInp.value = '';
        qtyInp.focus();
    }
    const dd = document.getElementById('trf_dropdown');
    if (dd) dd.style.display = 'none';
};

let isTransferProcessing = false;

window.executeTransfer = function() {
    if (isTransferProcessing) return;

    const src = document.getElementById('trf_source')?.value;
    const dst = document.getElementById('trf_dest')?.value;
    const productId = document.getElementById('trf_selected_id')?.value;
    const batchNo = document.getElementById('trf_selected_batch')?.value || 'BT-STOCK';
    const qtyVal = parseFloat(document.getElementById('trf_qty')?.value) || 0;
    const available = parseFloat(document.getElementById('trf_available')?.value) || 0;
    const note = document.getElementById('trf_note')?.value || '';

    if (!src) return showAlertModal("Validation", "Please select a Source Warehouse.");
    if (!dst) return showAlertModal("Validation", "Please select a Destination Warehouse.");
    if (src === dst) return showAlertModal("Validation", "Source and Destination warehouse cannot be the same.");
    if (!productId) return showAlertModal("Validation", "Please select a product from the list.");
    if (qtyVal <= 0) return showAlertModal("Validation", "Please enter a valid transfer quantity greater than 0.");
    if (qtyVal > available) return showAlertModal("Insufficient Stock", `You cannot transfer ${formatBD(qtyVal)} pcs. Available stock in source warehouse is only ${formatBD(available)} pcs.`);

    const btn = document.getElementById('btnExecuteTransferModal');
    const origHtml = btn ? btn.innerHTML : '<i class="fas fa-exchange-alt"></i> Complete Transfer';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Transferring...';
    }

    const payload = {
        sourceWh: src,
        destWh: dst,
        productId: productId,
        batchNo: batchNo,
        qty: qtyVal,
        note: note
    };

    isTransferProcessing = true;
    google.script.run
        .withSuccessHandler(res => {
            isTransferProcessing = false;
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            if (res && res.success) {
                closeModal('transferModal');
                
                // Immediately refresh both matrix and history
                loadInventoryData();
                loadRecentTransfersList();
                if (typeof loadWarehouseInfoData === 'function') loadWarehouseInfoData();

                showAlertModal("Stock Transfer Completed", 
                    `Successfully transferred ${formatBD(qtyVal)} units!\n\n` +
                    `• Reference: ${res.refId}\n` +
                    `• Route: ${src} → ${dst}\n\n` +
                    `Stock balances across both warehouses have been updated.`
                );
            } else {
                showAlertModal("Error", (res && res.error) || "Stock transfer failed.");
            }
        })
        .withFailureHandler(err => {
            isTransferProcessing = false;
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Stock transfer failed.");
        })
        .processStockTransfer(payload);
};

/* ========================================================
   WAREHOUSE STOCK ADJUSTMENT MODAL
   ======================================================== */
window.openStockAdjustModal = function(productId) {
    const p = (inventoryMatrixData || []).find(item => item.Product_ID === productId || (productId === 'P0015' && item.Product_ID === 'MN-SAO05') || (productId === 'MN-SAO05' && item.Product_ID === 'P0015'));
    if (!p) return;

    const modal = document.getElementById('stockAdjustModal');
    if (!modal) return;

    const titleEl = document.getElementById('stockAdjustTitle');
    const metaEl = document.getElementById('stockAdjustMeta');
    const gridEl = document.getElementById('stockAdjustGrid');
    const idInp = document.getElementById('stockAdjustProductId');

    if (idInp) idInp.value = p.Product_ID;
    if (titleEl) titleEl.textContent = `Adjust Stock: ${p.Product_Name}`;
    const upc = parseInt(p.UPC || p.upc) || 1;
    if (metaEl) {
        metaEl.innerHTML = `<span class="badge badge-ok">${escapeHtml(p.Product_ID)}</span> <span style="color:#e2e8f0; font-size:0.85rem; margin-left:6px;">1 CTN = ${upc} pcs</span>`;
    }

    if (gridEl) {
        gridEl.innerHTML = (inventoryWarehouses || []).map(w => {
            const wId = w.Warehouse_ID || w.warehouse_id;
            const wName = w.Warehouse_Name || w.warehouse_name;
            const curPcs = (p.Warehouse_Stock && p.Warehouse_Stock[wId] !== undefined) ? p.Warehouse_Stock[wId] : 0;
            const curCtn = Math.floor(curPcs / upc);

            return `
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; margin-bottom: 10px;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <strong style="color: #1e293b; font-size: 0.9rem;"><i class="fas fa-warehouse" style="color: #4361ee; margin-right: 6px;"></i> ${escapeHtml(wName)}</strong>
                    <span style="font-size: 0.78rem; color: #64748b;">Current: <b>${curCtn} CTN</b> (${curPcs} pcs)</span>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                    <div>
                        <label style="font-size: 0.75rem; font-weight: 700; color: #475569; display: block; margin-bottom: 3px;">Cartons (CTN)</label>
                        <input type="number" id="adj_ctn_${wId}" min="0" value="${curCtn}" class="form-control" style="height: 36px; font-weight: 700;" oninput="onAdjCtnChange('${wId}', ${upc})">
                    </div>
                    <div>
                        <label style="font-size: 0.75rem; font-weight: 700; color: #475569; display: block; margin-bottom: 3px;">Total Pieces (PCS)</label>
                        <input type="number" id="adj_pcs_${wId}" min="0" value="${curPcs}" class="form-control" style="height: 36px; font-weight: 700;" oninput="onAdjPcsChange('${wId}', ${upc})">
                    </div>
                </div>
            </div>`;
        }).join('');
    }

    modal.style.display = 'flex';
};

window.onAdjCtnChange = function(wId, upc) {
    const ctnVal = parseFloat(document.getElementById(`adj_ctn_${wId}`)?.value) || 0;
    const pcsInp = document.getElementById(`adj_pcs_${wId}`);
    if (pcsInp) pcsInp.value = Math.round(ctnVal * upc);
};

window.onAdjPcsChange = function(wId, upc) {
    const pcsVal = parseFloat(document.getElementById(`adj_pcs_${wId}`)?.value) || 0;
    const ctnInp = document.getElementById(`adj_ctn_${wId}`);
    if (ctnInp) ctnInp.value = Math.floor(pcsVal / upc);
};

window.executeStockAdjust = function() {
    const productId = document.getElementById('stockAdjustProductId')?.value;
    if (!productId) return;

    const updates = {};
    (inventoryWarehouses || []).forEach(w => {
        const wId = w.Warehouse_ID || w.warehouse_id;
        const pcs = parseFloat(document.getElementById(`adj_pcs_${wId}`)?.value) || 0;
        updates[wId] = pcs;
    });

    const btn = document.getElementById('btnSaveStockAdjust');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
    }

    google.script.run
        .withSuccessHandler(res => {
            if (btn) { btn.disabled = false; btn.innerHTML = origHtml; }
            if (res && res.success) {
                closeModal('stockAdjustModal');
                showAlertModal("Stock Updated", "Warehouse stock updated successfully.");
                if (typeof loadInventoryData === 'function') loadInventoryData();
                if (typeof loadProducts === 'function') loadProducts();
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to update stock.");
            }
        })
        .withFailureHandler(err => {
            if (btn) { btn.disabled = false; btn.innerHTML = origHtml; }
            showAlertModal("Error", (err && err.message) || "Failed to update stock.");
        })
        .adjustProductWarehouseStock(productId, updates);
};

// IN-PAGE TRANSFER FORM LOGIC (FOR THE TRANSFERS TAB)
function initPageTransferForm() {
    const s = document.getElementById('page_trf_source');
    const d = document.getElementById('page_trf_dest');
    if (!s || !d) return;

    const opts = '<option value="">Select Warehouse</option>' + (inventoryWarehouses || []).map(w => `<option value="${w.Warehouse_ID}">${escapeHtml(w.Warehouse_Name)}</option>`).join('');
    if (!s.children.length || s.children.length <= 1) s.innerHTML = opts;
    if (!d.children.length || d.children.length <= 1) d.innerHTML = opts;
}

window.onPageTrfSourceChange = function() {
    const src = document.getElementById('page_trf_source')?.value;
    const inp = document.getElementById('page_trf_search_input');
    const avail = document.getElementById('page_trf_available');
    const idInp = document.getElementById('page_trf_product_id');
    const batchInp = document.getElementById('page_trf_batch_no');
    const dd = document.getElementById('page_trf_dropdown');

    if (idInp) idInp.value = '';
    if (batchInp) batchInp.value = '';
    if (avail) avail.value = '';
    if (dd) dd.style.display = 'none';

    if (!src) {
        if (inp) {
            inp.value = '';
            inp.disabled = true;
            inp.placeholder = "Select source warehouse first...";
        }
        return;
    }

    if (inp) {
        inp.disabled = true;
        inp.value = '';
        inp.placeholder = "Loading inventory...";
    }

    google.script.run
        .withSuccessHandler(data => {
            pageTrf_availableBatches = (data || []).filter(b => (parseFloat(b.stock) || 0) > 0);
            if (inp) {
                inp.disabled = false;
                inp.placeholder = pageTrf_availableBatches.length ? "Click or type to search products..." : "No available stock in this warehouse";
            }
        })
        .withFailureHandler(() => {
            if (inp) {
                inp.disabled = false;
                inp.placeholder = "Failed to load products";
            }
        })
        .getBatchesForSale(src);
};

window.pageTrfShowDropdown = function() {
    pageTrfFilterProducts(document.getElementById('page_trf_search_input')?.value || '');
};

window.pageTrfFilterProducts = function(val) {
    const dd = document.getElementById('page_trf_dropdown');
    if (!dd) return;
    const q = (val || '').toLowerCase().trim();
    const matches = (pageTrf_availableBatches || []).filter(b => !q || b.name.toLowerCase().includes(q) || b.id.toLowerCase().includes(q) || (b.batch && b.batch.toLowerCase().includes(q)));

    if (matches.length) {
        dd.innerHTML = matches.map(b => `
            <div onclick="pageTrfSelectProductById('${escapeHtml(b.id)}', '${escapeHtml(b.batch || '')}')" style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; cursor: pointer; display: flex; justify-content: space-between; align-items: center; transition: background 0.15s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='white'">
                <div>
                    <strong style="color: #0f172a; font-size: 0.85rem;">${escapeHtml(b.name)}</strong>
                    <div style="font-size: 0.75rem; color: #64748b;">${escapeHtml(b.id)} ${b.batch ? '| Batch: ' + escapeHtml(b.batch) : ''}</div>
                </div>
                <span style="background: #ecfdf5; color: #059669; font-weight: 800; padding: 2px 8px; border-radius: 6px; font-size: 0.78rem;">
                    Stock: ${formatBD(b.stock)}
                </span>
            </div>`).join('');
        dd.style.display = 'block';
    } else {
        dd.innerHTML = `<div style="padding: 12px; color: #94a3b8; text-align: center; font-size: 0.82rem;">No stocked products found matching "${escapeHtml(val)}"</div>`;
        dd.style.display = 'block';
    }
};

window.pageTrfSelectProductById = function(productId, batchNo = '') {
    const item = (pageTrf_availableBatches || []).find(b => b.id === productId && (!batchNo || b.batch === batchNo)) || (pageTrf_availableBatches || []).find(b => b.id === productId);
    if (!item) return;

    const inp = document.getElementById('page_trf_search_input');
    if (inp) inp.value = item.name;
    const idInp = document.getElementById('page_trf_product_id');
    if (idInp) idInp.value = item.id;
    const batchInp = document.getElementById('page_trf_batch_no');
    if (batchInp) batchInp.value = item.batch || 'BT-STOCK';
    const avail = document.getElementById('page_trf_available');
    if (avail) avail.value = item.stock;
    const qtyInp = document.getElementById('page_trf_qty');
    if (qtyInp) {
        qtyInp.max = item.stock;
        qtyInp.value = '';
        qtyInp.focus();
    }
    const dd = document.getElementById('page_trf_dropdown');
    if (dd) dd.style.display = 'none';
};

window.executePageTransfer = function() {
    const src = document.getElementById('page_trf_source')?.value;
    const dst = document.getElementById('page_trf_dest')?.value;
    const productId = document.getElementById('page_trf_product_id')?.value;
    const batchNo = document.getElementById('page_trf_batch_no')?.value || 'BT-STOCK';
    const qtyVal = parseFloat(document.getElementById('page_trf_qty')?.value) || 0;
    const available = parseFloat(document.getElementById('page_trf_available')?.value) || 0;
    const note = document.getElementById('page_trf_note')?.value || '';

    if (!src) return showAlertModal("Validation", "Please select a Source Warehouse.");
    if (!dst) return showAlertModal("Validation", "Please select a Destination Warehouse.");
    if (src === dst) return showAlertModal("Validation", "Source and Destination warehouse cannot be the same.");
    if (!productId) return showAlertModal("Validation", "Please select a product from the dropdown.");
    if (qtyVal <= 0) return showAlertModal("Validation", "Please enter a valid transfer quantity greater than 0.");
    if (qtyVal > available) return showAlertModal("Insufficient Stock", `You cannot transfer ${formatBD(qtyVal)} pcs. Available stock in source warehouse is only ${formatBD(available)} pcs.`);

    const btn = document.getElementById('btnPageExecuteTransfer');
    const origHtml = btn ? btn.innerHTML : '<i class="fas fa-check-circle"></i> Execute Stock Transfer';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing Transfer...';
    }

    const payload = {
        sourceWh: src,
        destWh: dst,
        productId: productId,
        batchNo: batchNo,
        qty: qtyVal,
        note: note
    };

    google.script.run
        .withSuccessHandler(res => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            if (res && res.success) {
                // Clear input fields
                const searchInp = document.getElementById('page_trf_search_input');
                if (searchInp) searchInp.value = '';
                const idInp = document.getElementById('page_trf_product_id');
                if (idInp) idInp.value = '';
                const availInp = document.getElementById('page_trf_available');
                if (availInp) availInp.value = '';
                const qtyInp = document.getElementById('page_trf_qty');
                if (qtyInp) qtyInp.value = '';
                const noteInp = document.getElementById('page_trf_note');
                if (noteInp) noteInp.value = '';

                // Show success banner
                const banner = document.getElementById('invTrfBannerMsg');
                if (banner) {
                    banner.style.display = 'block';
                    banner.innerHTML = `
                        <div style="background: #ecfdf5; border: 1.5px solid #6ee7b7; border-radius: 12px; padding: 14px 20px; margin-bottom: 20px; color: #065f46; font-weight: 600; display: flex; align-items: center; justify-content: space-between; box-shadow: 0 2px 6px rgba(16, 185, 129, 0.1);">
                            <div style="display: flex; align-items: center; gap: 10px;">
                                <span style="display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: #10b981; color: white; font-size: 0.85rem;">
                                    <i class="fas fa-check"></i>
                                </span>
                                <div>
                                    <div style="font-weight: 800; font-size: 0.95rem; color: #065f46;">Stock Transfer Completed Successfully!</div>
                                    <div style="font-size: 0.82rem; color: #047857; margin-top: 2px;">
                                        Transferred <strong>${formatBD(qtyVal)} units</strong> from <strong>${src}</strong> to <strong>${dst}</strong> (Ref: <strong>${res.refId}</strong>).
                                    </div>
                                </div>
                            </div>
                            <span style="font-size: 0.78rem; background: #d1fae5; color: #047857; padding: 4px 10px; border-radius: 6px; font-weight: 700;">
                                Verified in Ledger
                            </span>
                        </div>`;
                }

                // Immediately refresh both the Matrix data, the History table, and the available batch cache
                loadInventoryData();
                loadRecentTransfersList();
                onPageTrfSourceChange();
                if (typeof loadWarehouseInfoData === 'function') loadWarehouseInfoData();

                showAlertModal("Transfer Completed", `Stock transfer ${res.refId} of ${formatBD(qtyVal)} units completed successfully!`);
            } else {
                showAlertModal("Error", (res && res.error) || "Stock transfer failed.");
            }
        })
        .withFailureHandler(err => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Stock transfer failed.");
        })
        .processStockTransfer(payload);
};

// TRANSFER HISTORY LIST
window.loadRecentTransfersList = function() {
    const tbody = document.getElementById('transferHistoryTableBody');
    if (!tbody) return;

    google.script.run
        .withSuccessHandler(res => {
            const list = (res && res.transfers) || [];
            if (!list.length) {
                tbody.innerHTML = '<tr><td colspan="9" class="text-center" style="padding: 24px; color: #64748b;">No stock transfers recorded yet.</td></tr>';
                return;
            }

            tbody.innerHTML = list.map((t, idx) => {
                const dt = t.date ? new Date(t.date) : null;
                const formattedDate = (dt && !isNaN(dt.getTime())) ? `${dt.toLocaleDateString()} ${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '-';
                const rowClass = (idx % 2 === 0) ? 'inv-row-odd' : 'inv-row-even';
                return `
                <tr class="${rowClass}">
                    <td><strong class="inv-cell-id">${escapeHtml(t.refId)}</strong></td>
                    <td class="trf-hist-date">${formattedDate}</td>
                    <td><strong class="trf-hist-product">${escapeHtml(t.productName)}</strong></td>
                    <td><span class="trf-hist-batch">${escapeHtml(t.batchNo || '-')}</span></td>
                    <td style="text-align: center; font-weight: 800; color: #3b82f6;">${formatBD(t.quantity)}</td>
                    <td><span class="trf-hist-wh-src">${escapeHtml(t.sourceWhName || t.sourceWhId || '-')}</span></td>
                    <td><span class="trf-hist-wh-dest">${escapeHtml(t.destWhName || t.destWhId || '-')}</span></td>
                    <td class="trf-hist-note">${escapeHtml(t.note || '-')}</td>
                    <td style="text-align: center;">
                        <span class="trf-completed-badge">
                            <i class="fas fa-check"></i> Completed
                        </span>
                    </td>
                </tr>`;
            }).join('');
        })
        .withFailureHandler(() => {
            tbody.innerHTML = '<tr><td colspan="9" class="text-center" style="padding: 24px; color: var(--danger);"><i class="fas fa-exclamation-circle"></i> Failed to load transfer history.</td></tr>';
        })
        .getTransferHistory();
};

// CUSTOMERS
let currentCustomerTypeFilter = '';

window.filterCustomersByType = function(typeName) {
    if (currentCustomerTypeFilter === typeName) {
        currentCustomerTypeFilter = ''; // toggle off
    } else {
        currentCustomerTypeFilter = typeName || '';
    }
    renderCustomerTypeDueCards();
    handleCustomerSearch();
};

window.renderCustomerTypeDueCards = function() {
    const container = document.getElementById('customerTypeDuesCardsContainer');
    if (!container) return;

    const typeDues = {};
    const typeCounts = {};

    allCustomers.forEach(c => {
        const cType = (c.Customer_Type || c.customer_type || 'Retail').trim();
        const due = parseFloat(c.Current_Due !== undefined ? c.Current_Due : c.current_due) || 0;
        typeDues[cType] = (typeDues[cType] || 0) + due;
        typeCounts[cType] = (typeCounts[cType] || 0) + 1;
    });

    const isDark = (typeof document !== 'undefined') && 
        (document.documentElement.getAttribute('data-theme') === 'dark' || document.body.classList.contains('dark-mode'));

    const typeConfig = {
        'Retail': {
            color: isDark ? '#38bdf8' : '#0284c7',
            badgeClass: 'badge-type-retail',
            icon: 'fas fa-store'
        },
        'Wholesale': {
            color: isDark ? '#c084fc' : '#9333ea',
            badgeClass: 'badge-type-wholesale',
            icon: 'fas fa-boxes'
        },
        'Corporate': {
            color: isDark ? '#fbbf24' : '#d97706',
            badgeClass: 'badge-type-corporate',
            icon: 'fas fa-building'
        },
        'Distributor': {
            color: isDark ? '#34d399' : '#059669',
            badgeClass: 'badge-type-distributor',
            icon: 'fas fa-truck'
        },
        'Dealer': {
            color: isDark ? '#818cf8' : '#4f46e5',
            badgeClass: 'badge-type-dealer',
            icon: 'fas fa-handshake'
        }
    };

    const types = Object.keys(typeDues).sort((a, b) => (typeDues[b] || 0) - (typeDues[a] || 0));

    if (!types.length) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML = types.map(t => {
        const conf = typeConfig[t] || {
            color: isDark ? '#2dd4bf' : '#0d9488',
            badgeClass: 'badge-type-default',
            icon: 'fas fa-tag'
        };
        const due = typeDues[t] || 0;
        const count = typeCounts[t] || 0;
        const isActive = currentCustomerTypeFilter && currentCustomerTypeFilter.toLowerCase() === t.toLowerCase();
        const valueColor = due > 0 ? conf.color : (isDark ? '#34d399' : '#10b981');
        const activeShadow = isActive ? (isDark ? `0 0 0 2px ${conf.color}, 0 4px 16px rgba(0,0,0,0.5)` : `0 0 0 2px ${conf.color}`) : '';

        return `
        <div class="stat-card customer-stat-card customer-type-card ${isActive ? 'active-filter' : ''}" 
             onclick="filterCustomersByType('${escapeHtml(t)}')" 
             title="Click to filter by ${escapeHtml(t)}" 
             style="border-left: 4px solid ${conf.color}; ${activeShadow ? 'box-shadow: ' + activeShadow + ';' : ''}">
            <div class="customer-card-header-row">
                <div class="customer-card-label">
                    <i class="${conf.icon}" style="color: ${conf.color};"></i>
                    <span>${escapeHtml(t)} Due</span>
                </div>
                <span class="customer-type-badge ${conf.badgeClass}">
                    ${count} ${count === 1 ? 'client' : 'clients'}
                </span>
            </div>
            <div class="stat-value customer-stat-value customer-type-due-val" style="color: ${valueColor};">
                ৳ ${formatBD(due)}
            </div>
        </div>`;
    }).join('');
};

window.loadCustomerData = function() {
    google.script.run.withSuccessHandler(custs => {
        allCustomers = custs || [];
        filteredCustomers = [...allCustomers];
        customerPage = 1;
        let totalDue = allCustomers.reduce((acc, c) => acc + (parseFloat(c.Current_Due) || 0), 0);
        const countEl = document.getElementById('totalCustomersCount');
        const duesEl = document.getElementById('totalOutstandingDues');
        if (countEl) countEl.textContent = allCustomers.length;
        if (duesEl) duesEl.textContent = '৳ ' + formatBD(totalDue);
        renderCustomerTypeDueCards();
        renderCustomerTable();
    }).getData('Customers');
};

window.handleCustomerSearch = function() {
    const q = (document.getElementById('customerSearchInput')?.value || '').toLowerCase().trim();
    filteredCustomers = allCustomers.filter(c => {
        const cType = (c.Customer_Type || c.customer_type || 'Retail').trim();
        const matchesType = !currentCustomerTypeFilter || cType.toLowerCase() === currentCustomerTypeFilter.toLowerCase();
        const matchesQ = !q || 
            (c.Customer_Name || '').toLowerCase().includes(q) || 
            (c.Phone && String(c.Phone).toLowerCase().includes(q)) ||
            (c.Address && String(c.Address).toLowerCase().includes(q)) ||
            (cType.toLowerCase().includes(q));

        return matchesType && matchesQ;
    });
    customerPage = 1;
    renderCustomerTable();
};

let customerPage = 1;
const customerRowsPerPage = 10;

window.renderCustomerTable = function() {
    const tbody = document.getElementById('customerTableBody');
    if (!tbody) return;

    const total = filteredCustomers.length;
    if (!total) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-center" style="padding: 24px; color: var(--text-muted);">No customers found.</td></tr>';
        updateCustomerPagination(0);
        return;
    }

    const totalPages = Math.ceil(total / customerRowsPerPage) || 1;
    if (customerPage > totalPages) customerPage = totalPages;
    if (customerPage < 1) customerPage = 1;

    const startIdx = (customerPage - 1) * customerRowsPerPage;
    const pagedCustomers = filteredCustomers.slice(startIdx, startIdx + customerRowsPerPage);

    const typeBadgeClasses = {
        'Retail': 'badge-type-retail',
        'Wholesale': 'badge-type-wholesale',
        'Corporate': 'badge-type-corporate',
        'Distributor': 'badge-type-distributor',
        'Dealer': 'badge-type-dealer'
    };

    const isViewer = window.isViewerRole();

    tbody.innerHTML = pagedCustomers.map(c => {
        const custType = (c.Customer_Type || c.customer_type || 'Retail').trim();
        const badgeClass = typeBadgeClasses[custType] || 'badge-type-default';
        const due = parseFloat(c.Current_Due !== undefined ? c.Current_Due : c.current_due) || 0;
        return `
        <tr>
            <td><strong>${escapeHtml(c.Customer_ID)}</strong></td>
            <td><strong>${escapeHtml(c.Customer_Name)}</strong></td>
            <td><span class="customer-type-badge ${badgeClass}" style="padding: 2px 10px; font-size: 0.75rem;">${escapeHtml(custType)}</span></td>
            <td>${escapeHtml(c.Phone || 'N/A')}</td>
            <td>${escapeHtml(c.Address || 'N/A')}</td>
            <td style="color:${due > 0 ? 'var(--danger)' : 'var(--success)'}; font-weight:800;">৳ ${formatBD(due)}</td>
            <td>
                <div style="display:flex; gap:6px; align-items:center;">
                    <button type="button" class="btn btn-primary btn-sm" onclick="recordCustomerPayment('${c.Customer_ID}', '${escapeHtml(c.Customer_Name)}', ${due})" style="display:inline-flex; align-items:center; gap:4px; padding:5px 12px; font-weight:600;">
                        <i class="fas fa-hand-holding-usd"></i> Pay
                    </button>
                    <button type="button" class="btn btn-secondary btn-sm btn-customer-edit" onclick="openEditCustomerModal('${c.Customer_ID}')" ${isViewer ? 'disabled style="opacity:0.4;cursor:not-allowed;" title="Permission Denied: Viewers cannot edit customers"' : 'title="Edit Customer"'}>
                        <i class="fas fa-edit"></i> Edit
                    </button>
                </div>
            </td>
        </tr>`;
    }).join('');

    updateCustomerPagination(total);
    if (window.applyRolePermissions) window.applyRolePermissions();
};

window.updateCustomerPagination = function(total) {
    const totalPages = Math.ceil(total / customerRowsPerPage) || 1;
    const start = total === 0 ? 0 : (customerPage - 1) * customerRowsPerPage + 1;
    const end = Math.min(customerPage * customerRowsPerPage, total);

    const startEl = document.getElementById('custStartRange');
    const endEl = document.getElementById('custEndRange');
    const totalEl = document.getElementById('custTotalItems');
    const curPageEl = document.getElementById('custCurrentPage');
    const totalPagesEl = document.getElementById('custTotalPages');
    const prevBtn = document.getElementById('custPrevBtn');
    const nextBtn = document.getElementById('custNextBtn');

    if (startEl) startEl.textContent = start;
    if (endEl) endEl.textContent = end;
    if (totalEl) totalEl.textContent = total;
    if (curPageEl) curPageEl.textContent = total === 0 ? 0 : customerPage;
    if (totalPagesEl) totalPagesEl.textContent = totalPages;
    if (prevBtn) prevBtn.disabled = customerPage <= 1 || total === 0;
    if (nextBtn) nextBtn.disabled = customerPage >= totalPages || total === 0;
};

window.changeCustomerPage = function(dir) {
    const total = filteredCustomers.length;
    const totalPages = Math.ceil(total / customerRowsPerPage) || 1;
    const newPage = customerPage + dir;
    if (newPage >= 1 && newPage <= totalPages) {
        customerPage = newPage;
        renderCustomerTable();
        const tableCard = document.querySelector('#view_customers .chart-card');
        if (tableCard) {
            tableCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }
};

// Sync customer, report cards, and master settings on dark/light theme switch
if (typeof window !== 'undefined') {
    window.addEventListener('shoppilot-theme-changed', function() {
        if (typeof window.renderCustomerTypeDueCards === 'function') {
            window.renderCustomerTypeDueCards();
        }
        const rptView = document.getElementById('view_reports');
        if (rptView && rptView.style.display !== 'none' && typeof window.generateAnalyticalReport === 'function') {
            const hasGenerated = document.getElementById('reportHeader')?.children.length > 0;
            if (hasGenerated) {
                try { window.generateAnalyticalReport(); } catch (e) {}
            }
        }
        const whView = document.getElementById('view_warehouse_info');
        if (whView && whView.style.display !== 'none' && typeof window.renderWarehouseInfoView === 'function' && window._lastWarehouseInfoData) {
            try { window.renderWarehouseInfoView(window._lastWarehouseInfoData); } catch (e) {}
        }
        if (typeof window.refreshMasterLists === 'function') {
            try { window.refreshMasterLists(); } catch (e) {}
        }
    });
}

window.syncCustomerTypeDropdowns = function(selectedVal) {
    const typeSelect = document.getElementById('c_type');
    if (!typeSelect) return;
    google.script.run.withSuccessHandler(types => {
        const activeTypes = (types || []).filter(t => (t.Status || t.status || 'Active') === 'Active');
        const defaultList = ['Retail', 'Wholesale', 'Corporate', 'Distributor', 'Dealer'];
        const listToUse = activeTypes.length > 0 ? activeTypes.map(t => t.Type_Name || t.type_name) : defaultList;
        
        typeSelect.innerHTML = listToUse.map(t => 
            `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`
        ).join('');
        if (selectedVal && listToUse.includes(selectedVal)) {
            typeSelect.value = selectedVal;
        } else if (listToUse.includes('Retail')) {
            typeSelect.value = 'Retail';
        }
    }).getData('Settings_Customer_Types');
};

window.openCustomerModal = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot create new customers.");
    }
    const form = document.getElementById('customerForm');
    if (form) form.reset();
    const idEl = document.getElementById('c_id');
    if (idEl) idEl.value = '';
    const titleEl = document.getElementById('customerModalTitle');
    if (titleEl) titleEl.innerHTML = '<i class="fas fa-user-plus"></i> Add New Customer';
    const btnTextEl = document.getElementById('btnSaveCustomerText');
    if (btnTextEl) btnTextEl.textContent = 'Save Customer';
    const dueLabel = document.getElementById('c_due_label');
    if (dueLabel) dueLabel.textContent = 'Opening Due (৳)';
    const dueInp = document.getElementById('c_due');
    if (dueInp) {
        dueInp.value = '0';
        dueInp.disabled = false;
    }
    const statusSelect = document.getElementById('c_status');
    if (statusSelect) statusSelect.value = 'Active';
    syncCustomerTypeDropdowns('Retail');
    const modal = document.getElementById('customerModal');
    if (modal) modal.style.display = 'flex';
};

window.openEditCustomerModal = function(custId) {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot edit customers.");
    }
    const cust = (allCustomers || []).find(c => String(c.Customer_ID).trim() === String(custId).trim());
    if (!cust) return showAlertModal("Not Found", "Customer record not found.");

    const idEl = document.getElementById('c_id');
    if (idEl) idEl.value = cust.Customer_ID;

    const titleEl = document.getElementById('customerModalTitle');
    if (titleEl) titleEl.innerHTML = `<i class="fas fa-user-edit"></i> Edit Customer (${escapeHtml(cust.Customer_ID)})`;

    const btnTextEl = document.getElementById('btnSaveCustomerText');
    if (btnTextEl) btnTextEl.textContent = 'Update Customer';

    const nameEl = document.getElementById('c_name');
    if (nameEl) nameEl.value = cust.Customer_Name || '';

    const phoneEl = document.getElementById('c_phone');
    if (phoneEl) phoneEl.value = cust.Phone || '';

    const addrEl = document.getElementById('c_address');
    if (addrEl) addrEl.value = cust.Address || '';

    const dueLabel = document.getElementById('c_due_label');
    if (dueLabel) dueLabel.textContent = 'Current Due (৳)';

    const dueInp = document.getElementById('c_due');
    if (dueInp) {
        dueInp.value = cust.Current_Due !== undefined ? cust.Current_Due : (cust.Opening_Due || 0);
    }

    const statusSelect = document.getElementById('c_status');
    if (statusSelect) statusSelect.value = cust.Status || cust.status || 'Active';

    syncCustomerTypeDropdowns(cust.Customer_Type || cust.customer_type || 'Retail');

    const modal = document.getElementById('customerModal');
    if (modal) modal.style.display = 'flex';
};

window.saveCustomer = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot create or edit customers.");
    }
    const custId = document.getElementById('c_id')?.value?.trim();
    const name = document.getElementById('c_name')?.value?.trim();
    if (!name) return showAlertModal("Validation", "Customer Name is required.");
    const customerType = document.getElementById('c_type')?.value || 'Retail';
    const phone = document.getElementById('c_phone')?.value?.trim() || '';
    const address = document.getElementById('c_address')?.value?.trim() || '';
    const due = parseFloat(document.getElementById('c_due')?.value) || 0;
    const status = document.getElementById('c_status')?.value || 'Active';

    const isEdit = Boolean(custId);
    const data = {
        Customer_ID: isEdit ? custId : 'AUTO',
        Customer_Name: name,
        Customer_Type: customerType,
        Phone: phone,
        Address: address,
        Current_Due: due,
        Status: status
    };
    if (!isEdit) {
        data.Opening_Due = due;
    }

    google.script.run
        .withSuccessHandler((res) => {
            closeModal('customerModal');
            loadCustomerData();
            if (res && res.warning) {
                showAlertModal(isEdit ? "Customer Updated" : "Customer Added", res.warning);
            } else {
                showAlertModal("Success", isEdit ? "Customer updated successfully!" : "Customer added successfully!");
            }
        })
        .withFailureHandler((err) => {
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to save customer.");
        })
        .writeData('Customers', data);
};

let currentCustomerInvoices = [];

window.recordCustomerPayment = function(id, name, due) {
    const custIdEl = document.getElementById('pay_cust_id');
    if (custIdEl) custIdEl.value = id;
    const custNameEl = document.getElementById('pay_cust_name');
    if (custNameEl) custNameEl.textContent = name;
    const custDueEl = document.getElementById('pay_cust_due');
    if (custDueEl) custDueEl.textContent = '৳ ' + formatBD(due);

    // Set today's date
    const dateEl = document.getElementById('pay_date');
    if (dateEl) dateEl.value = new Date().toISOString().split('T')[0];

    const memoEl = document.getElementById('pay_memo_no');
    if (memoEl) memoEl.value = '';

    const amtEl = document.getElementById('pay_amount');
    if (amtEl) amtEl.value = '0.00';

    const noteEl = document.getElementById('pay_note');
    if (noteEl) noteEl.value = '';

    const modeEl = document.getElementById('pay_mode');
    if (modeEl) modeEl.value = 'Cash';

    // Populate Categories in Category dropdown
    const catEl = document.getElementById('pay_category');
    if (catEl) {
        catEl.innerHTML = '<option value="All / General">All / General</option>';
        google.script.run.withSuccessHandler(categories => {
            if (categories && categories.length) {
                categories.forEach(c => {
                    const cName = c.Category_Name || c.category_name;
                    if (cName) {
                        const opt = document.createElement('option');
                        opt.value = cName;
                        opt.textContent = cName;
                        catEl.appendChild(opt);
                    }
                });
            }
        }).getData('Categories');
    }

    // Populate Banks in Bank dropdown
    const bankEl = document.getElementById('pay_bank');
    if (bankEl) {
        bankEl.innerHTML = '<option value="">-- Select Bank (Optional) --</option>';
        google.script.run.withSuccessHandler(banks => {
            if (banks && banks.length) {
                banks.forEach(b => {
                    const bName = b.Bank_Name || b.bank_name;
                    if (bName) {
                        const opt = document.createElement('option');
                        opt.value = bName;
                        opt.textContent = bName;
                        bankEl.appendChild(opt);
                    }
                });
            }
        }).getData('Settings_Banks');
    }

    // Populate Specific Invoices for this customer
    const invSelect = document.getElementById('pay_invoice');
    if (invSelect) {
        invSelect.innerHTML = '<option value="">-- Bulk Payment / Advance --</option>';
    }
    currentCustomerInvoices = [];
    google.script.run.withSuccessHandler(invoices => {
        currentCustomerInvoices = invoices || [];
        if (invSelect && currentCustomerInvoices.length > 0) {
            currentCustomerInvoices.forEach(inv => {
                const opt = document.createElement('option');
                opt.value = inv.invoiceNo;
                opt.textContent = `${inv.invoiceNo} (Due: ৳ ${formatBD(inv.due)}${inv.memoNo ? ', Memo: ' + inv.memoNo : ''})`;
                invSelect.appendChild(opt);
            });
        }
    }).getCustomerPendingInvoices(id);

    const modal = document.getElementById('paymentModal');
    if (modal) modal.style.display = 'flex';
};

window.onPaymentInvoiceSelect = function(invNo) {
    const amtEl = document.getElementById('pay_amount');
    const memoEl = document.getElementById('pay_memo_no');
    if (!invNo) {
        if (amtEl) amtEl.value = '0.00';
        return;
    }
    const inv = currentCustomerInvoices.find(i => String(i.invoiceNo).trim() === String(invNo).trim());
    if (inv) {
        if (amtEl) amtEl.value = (parseFloat(inv.due) || 0).toFixed(2);
        if (memoEl && inv.memoNo) memoEl.value = inv.memoNo;
    }
};

window.onPaymentModeSelect = function(mode) {
    const bankSelect = document.getElementById('pay_bank');
    if (mode === 'Bank' || mode === 'Cheque') {
        if (bankSelect && !bankSelect.value) {
            bankSelect.focus();
        }
    }
};

let isPaymentProcessing = false;

window.processPayment = function() {
    if (isPaymentProcessing) {
        console.warn("Payment is already being processed. Ignoring multiple clicks.");
        return;
    }

    const custId = document.getElementById('pay_cust_id')?.value || '';
    const amt = parseFloat(document.getElementById('pay_amount')?.value) || 0;
    if (!custId || amt <= 0) {
        return showAlertModal("Validation", "Please enter a valid payment amount greater than zero.");
    }

    const payBtn = document.getElementById('btnProcessPayment');
    const origHtml = payBtn ? payBtn.innerHTML : '';

    const unlockPayBtn = () => {
        isPaymentProcessing = false;
        if (payBtn) {
            payBtn.disabled = false;
            payBtn.innerHTML = origHtml || '<i class="fas fa-check"></i> Save Payment';
        }
    };

    isPaymentProcessing = true;
    if (payBtn) {
        payBtn.disabled = true;
        payBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving Payment...';
    }

    const payload = {
        customerId: custId,
        amount: amt,
        paymentMode: document.getElementById('pay_mode')?.value || 'Cash',
        date: document.getElementById('pay_date')?.value || new Date().toISOString().split('T')[0],
        memoNo: document.getElementById('pay_memo_no')?.value?.trim() || '',
        invoiceNo: document.getElementById('pay_invoice')?.value || '',
        category: document.getElementById('pay_category')?.value || 'All / General',
        bankName: document.getElementById('pay_bank')?.value || '',
        narration: document.getElementById('pay_note')?.value?.trim() || ''
    };

    google.script.run
        .withSuccessHandler(res => {
            unlockPayBtn();
            if (res && res.success) {
                closeModal('paymentModal');
                loadCustomerData();
                showAlertModal("Success", "Payment recorded successfully!");
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to process payment.");
            }
        })
        .withFailureHandler(err => {
            unlockPayBtn();
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to record payment.");
        })
        .addCustomerPayment(payload);
};

// SUPPLIERS
window.loadSupplierData = function() {
    google.script.run.withSuccessHandler(supps => {
        allSuppliers = supps || [];
        const tbody = document.getElementById('supplierTableBody');
        if (!tbody) return;
        if (!allSuppliers.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="text-center" style="padding: 20px; color: #94a3b8;">No suppliers found.</td></tr>';
            return;
        }
        const isViewer = window.isViewerRole();
        tbody.innerHTML = allSuppliers.map(s => {
            const sid = s.Supplier_ID || s.supplier_id || '';
            const sname = s.Supplier_Name || s.supplier_name || '';
            const contact = s.Contact_Person || s.contact_person || '';
            const phone = s.Phone || s.phone || '';
            return `
            <tr>
                <td><strong class="supplier-id-badge">${escapeHtml(sid)}</strong></td>
                <td><strong class="supplier-name-text">${escapeHtml(sname)}</strong></td>
                <td>${escapeHtml(contact || 'N/A')}</td>
                <td>${escapeHtml(phone || 'N/A')}</td>
                <td>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="openEditSupplierModal('${escapeHtml(sid)}')" ${isViewer ? 'disabled style="opacity:0.4;cursor:not-allowed;" title="Permission Denied: Viewers cannot edit suppliers"' : ''} style="display: inline-flex; align-items: center; gap: 5px; padding: 5px 12px; font-weight: 600;">
                        <i class="fas fa-edit"></i> Edit
                    </button>
                </td>
            </tr>`;
        }).join('');
        if (window.applyRolePermissions) window.applyRolePermissions();
    }).getData('Suppliers');
};

window.openSupplierModal = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot create new suppliers.");
    }
    const form = document.getElementById('supplierForm');
    if (form) form.reset();
    const idEl = document.getElementById('s_id');
    if (idEl) idEl.value = '';
    const titleEl = document.getElementById('supplierModalTitle');
    if (titleEl) titleEl.innerHTML = '<i class="fas fa-truck-loading"></i> Add Supplier';
    const btnText = document.getElementById('btnSaveSupplierText');
    if (btnText) btnText.textContent = 'Save Supplier';
    const modal = document.getElementById('supplierModal');
    if (modal) modal.style.display = 'flex';
};

window.openEditSupplierModal = function(suppId) {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot edit suppliers.");
    }
    if (!suppId) return;
    const supp = (allSuppliers || []).find(s => String(s.Supplier_ID || s.supplier_id).trim() === String(suppId).trim());
    if (!supp) return showAlertModal("Not Found", "Supplier record not found.");

    const idEl = document.getElementById('s_id');
    if (idEl) idEl.value = supp.Supplier_ID || supp.supplier_id || '';

    const nameEl = document.getElementById('s_name');
    if (nameEl) nameEl.value = supp.Supplier_Name || supp.supplier_name || '';

    const contactEl = document.getElementById('s_contact');
    if (contactEl) contactEl.value = supp.Contact_Person || supp.contact_person || '';

    const phoneEl = document.getElementById('s_phone');
    if (phoneEl) phoneEl.value = supp.Phone || supp.phone || '';

    const titleEl = document.getElementById('supplierModalTitle');
    if (titleEl) titleEl.innerHTML = `<i class="fas fa-edit"></i> Edit Supplier (${escapeHtml(supp.Supplier_ID || supp.supplier_id)})`;

    const btnText = document.getElementById('btnSaveSupplierText');
    if (btnText) btnText.textContent = 'Update Supplier';

    const modal = document.getElementById('supplierModal');
    if (modal) modal.style.display = 'flex';
};

window.saveSupplier = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot create or edit suppliers.");
    }
    const suppId = document.getElementById('s_id')?.value?.trim();
    const name = document.getElementById('s_name')?.value?.trim();
    if (!name) return showAlertModal("Validation", "Supplier Name is required.");
    const contact = document.getElementById('s_contact')?.value?.trim() || '';
    const phone = document.getElementById('s_phone')?.value?.trim() || '';

    const isEdit = Boolean(suppId);
    const data = {
        Supplier_ID: isEdit ? suppId : 'AUTO',
        Supplier_Name: name,
        Contact_Person: contact,
        Phone: phone
    };

    google.script.run
        .withSuccessHandler((res) => {
            closeModal('supplierModal');
            loadSupplierData();
            refreshMasterLists();
            if (window.loadGlobalMetadata) window.loadGlobalMetadata();
            showAlertModal("Success", isEdit ? "Supplier updated successfully!" : "Supplier added successfully!");
        })
        .withFailureHandler((err) => {
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to save supplier.");
        })
        .writeData('Suppliers', data);
};

// SALES RETURNS
window.initSalesReturnsView = function() {
    const inputEl = document.getElementById('invSearchInput');
    if (inputEl && !inputEl.value.trim()) {
        inputEl.value = 'INV-2026-0001';
    }
};

window.fetchSalesInvoiceForReturn = function() {
    const invInput = document.getElementById('invSearchInput');
    const inv = invInput?.value?.trim();
    if (!inv) return showAlertModal("Validation", "Please enter a Sales Invoice Number (e.g. INV-2026-0001).");

    const btn = document.getElementById('btnSearchSalesReturn');
    const origHtml = btn ? btn.innerHTML : '<i class="fas fa-search"></i> Search';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Searching...';
    }

    google.script.run
        .withSuccessHandler(res => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            if (res && res.success && res.items) {
                currentReturnInvoiceData = res;
                const resultArea = document.getElementById('invoiceReturnResultArea');
                if (resultArea) resultArea.style.display = 'block';

                const custEl = document.getElementById('retDispCust');
                if (custEl) custEl.textContent = res.customerName || 'WALK-IN';

                const dateEl = document.getElementById('retDispDate');
                if (dateEl) dateEl.textContent = res.formattedDate || (res.date ? String(res.date).split('T')[0] : '-');

                const statusEl = document.getElementById('retDispStatus');
                if (statusEl) statusEl.textContent = res.status || res.paymentType || 'Completed';

                const banner = document.getElementById('salesRetBannerMsg');
                if (banner) banner.style.display = 'none';

                renderSalesReturnItems();
            } else {
                showAlertModal("Not Found", (res && res.error) || "Invoice record not found.");
            }
        })
        .withFailureHandler(err => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to fetch sales invoice details.");
        })
        .getInvoiceDetails(inv);
};

window.renderSalesReturnItems = function() {
    const container = document.getElementById('salesReturnItemList');
    if (!container || !currentReturnInvoiceData || !currentReturnInvoiceData.items) return;

    if (!currentReturnInvoiceData.items.length) {
        container.innerHTML = '<div class="sales-ret-empty-msg">No items found in this sales invoice.</div>';
        calculateReturnTotalRefund();
        return;
    }

    const isViewer = window.isViewerRole();

    container.innerHTML = currentReturnInvoiceData.items.map((i, idx) => {
        const isCompleted = i.Remaining_Qty <= 0;
        return `
        <div class="sales-ret-item-card">
            <div style="min-width: 0; flex: 1;">
                <h4 class="sales-ret-item-title">${escapeHtml(i.Product_Name)}</h4>
                <div class="sales-ret-item-meta">
                    ${i.Batch_No ? `<span>Batch: <strong class="sales-ret-meta-val">${escapeHtml(i.Batch_No)}</strong></span><span class="sales-ret-meta-sep">|</span>` : ''}
                    <span>Unit Price: <strong class="sales-ret-meta-val">৳${formatBD(i.Sale_Price, 2)}</strong></span>
                    <span class="sales-ret-meta-sep">|</span>
                    <span>Sold Qty: <strong class="sales-ret-qty-val">${formatBD(i.Quantity)}</strong></span>
                    ${i.Returned_Qty > 0 ? `
                        <span class="sales-ret-meta-sep">|</span>
                        <span class="sales-ret-badge-returned">
                            <i class="fas fa-undo"></i> Returned: ${formatBD(i.Returned_Qty)} pcs
                        </span>
                        <span class="sales-ret-badge-remaining">
                            Remaining: ${formatBD(i.Remaining_Qty)} pcs
                        </span>
                    ` : ''}
                </div>
            </div>

            <div style="display: flex; align-items: center; gap: 12px; flex-shrink: 0;">
                ${isCompleted ? `
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span class="sales-ret-badge-completed">
                            <i class="fas fa-check-circle"></i> All ${formatBD(i.Returned_Qty)} pcs Returned
                        </span>
                    </div>
                ` : `
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <label class="sales-ret-input-label">RETURN QTY:</label>
                        <input type="number" id="ret_qty_${idx}" class="form-control sales-ret-qty-input" value="0" min="0" max="${i.Remaining_Qty}" oninput="calculateReturnTotalRefund()" ${isViewer ? 'disabled style="cursor:not-allowed;opacity:0.5;" title="Permission Denied: Viewers cannot take returns"' : ''}>
                    </div>
                    <button type="button" class="btn btn-primary btn-sales-ret-action" id="btn_submit_sale_ret_${idx}" onclick="submitSingleSalesItemReturn(${idx})" ${isViewer ? 'disabled style="cursor:not-allowed;opacity:0.4;" title="Permission Denied: Viewers cannot take returns"' : ''}>
                        <i class="fas fa-undo-alt"></i> Return
                    </button>
                `}
            </div>
        </div>`;
    }).join('');

    calculateReturnTotalRefund();
    if (window.applyRolePermissions) window.applyRolePermissions();
};

window.calculateReturnTotalRefund = function() {
    if (!currentReturnInvoiceData || !currentReturnInvoiceData.items) return;
    let tot = 0;
    currentReturnInvoiceData.items.forEach((item, idx) => {
        const q = parseFloat(document.getElementById('ret_qty_' + idx)?.value) || 0;
        tot += (q * (parseFloat(item.Sale_Price) || 0));
    });
    const refEl = document.getElementById('retTotalRefundText');
    if (refEl) refEl.textContent = '৳ ' + formatBD(tot, 2);
};

window.submitSingleSalesItemReturn = function(itemIdx) {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot take sales returns.");
    }
    if (!currentReturnInvoiceData || !currentReturnInvoiceData.items) return;
    const item = currentReturnInvoiceData.items[itemIdx];
    if (!item) return;

    const qtyInp = document.getElementById('ret_qty_' + itemIdx);
    const returnQty = parseFloat(qtyInp?.value) || 0;

    if (returnQty <= 0) {
        return showAlertModal("Validation", "Please enter a return quantity greater than 0.");
    }

    if (returnQty > item.Remaining_Qty) {
        return showAlertModal("Quantity Exceeded", `You can return at most ${formatBD(item.Remaining_Qty)} pcs for this item.`);
    }

    const btn = document.getElementById('btn_submit_sale_ret_' + itemIdx);
    const origHtml = btn ? btn.innerHTML : '<i class="fas fa-undo-alt"></i> Return';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing...';
    }

    const payload = {
        invoiceNo: item.Invoice_No || currentReturnInvoiceData.invoiceNo,
        customerId: currentReturnInvoiceData.customerId,
        items: [{
            productId: item.Product_ID,
            productName: item.Product_Name,
            returnQty: returnQty,
            unitPrice: item.Sale_Price,
            warehouseId: item.Warehouse_ID,
            saleId: item.Sale_ID,
            batchNo: item.Batch_No,
            totalSold: item.Quantity
        }]
    };

    google.script.run
        .withSuccessHandler(res => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            if (res && res.success) {
                const retInfo = (res.returnedItems && res.returnedItems[0]) || {};
                const totalReturned = retInfo.totalReturnedPcs !== undefined ? retInfo.totalReturnedPcs : ((item.Returned_Qty || 0) + returnQty);
                const remPcs = retInfo.remainingPcs !== undefined ? retInfo.remainingPcs : Math.max(0, item.Quantity - totalReturned);

                item.Returned_Qty = totalReturned;
                item.Remaining_Qty = remPcs;
                item.isFullyReturned = remPcs <= 0;

                renderSalesReturnItems();

                // Show top notification banner
                const banner = document.getElementById('salesRetBannerMsg');
                if (banner) {
                    banner.style.display = 'block';
                    banner.innerHTML = `
                        <div class="sales-ret-banner-box">
                            <div style="display: flex; align-items: center; gap: 10px;">
                                <span class="sales-ret-banner-icon">
                                    <i class="fas fa-check"></i>
                                </span>
                                <div>
                                    <div class="sales-ret-banner-title">Sales Return Processed!</div>
                                    <div class="sales-ret-banner-desc">
                                        Returned: <strong>${formatBD(returnQty)} pcs</strong> of ${escapeHtml(item.Product_Name)}. 
                                        Total Returned to Stock: <strong class="sales-ret-banner-bold">${formatBD(totalReturned)} pcs</strong> 
                                        (Remaining: <strong>${formatBD(remPcs)} pcs</strong>) | Refund: <strong>৳${formatBD(res.refund || (returnQty * item.Sale_Price), 2)}</strong>.
                                    </div>
                                </div>
                            </div>
                            <span class="sales-ret-banner-tag">
                                Stock Restocked
                            </span>
                        </div>`;
                }

                // Show Modal Alert confirmation
                showAlertModal("Sales Return Completed", 
                    `Successfully processed return of ${formatBD(returnQty)} pcs of ${item.Product_Name}!\n\n` +
                    `• Total Returned to Stock: ${formatBD(totalReturned)} pcs\n` +
                    `• Remaining Sold Qty: ${formatBD(remPcs)} pcs\n` +
                    `• Calculated Refund / Due Credit: ৳${formatBD(res.refund || (returnQty * item.Sale_Price), 2)}\n\n` +
                    `Inventory stock has been restocked and customer ledger updated.`
                );

                if (window.loadPosRecentSales) loadPosRecentSales();
                if (window.loadDashboardData) loadDashboardData();
                if (window.loadInventoryData) loadInventoryData();
                if (window.loadCustomerData) loadCustomerData();
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to process sales return.");
            }
        })
        .withFailureHandler(err => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to process sales return.");
        })
        .processBulkSalesReturn(payload);
};

window.submitInvoiceSalesReturn = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot take sales returns.");
    }
    if (!currentReturnInvoiceData || !currentReturnInvoiceData.items) return;
    const items = [];
    currentReturnInvoiceData.items.forEach((item, idx) => {
        const q = parseFloat(document.getElementById('ret_qty_' + idx)?.value) || 0;
        if (q > 0) {
            items.push({ 
                productId: item.Product_ID, 
                productName: item.Product_Name,
                returnQty: q, 
                unitPrice: item.Sale_Price, 
                warehouseId: item.Warehouse_ID,
                saleId: item.Sale_ID,
                batchNo: item.Batch_No,
                totalSold: item.Quantity
            });
        }
    });

    if (!items.length) {
        return showAlertModal("Validation", "Please enter return quantity for at least one item.");
    }

    const btn = document.getElementById('btnSubmitBulkSalesReturn');
    const origHtml = btn ? btn.innerHTML : '<i class="fas fa-undo-alt"></i> Process All Returns';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing...';
    }

    google.script.run
        .withSuccessHandler(res => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            if (res && res.success) {
                const totalReturnedPcsCount = items.reduce((sum, i) => sum + i.returnQty, 0);

                // Update items state with results
                if (res.returnedItems && res.returnedItems.length) {
                    res.returnedItems.forEach(ret => {
                        const itm = currentReturnInvoiceData.items.find(i => (ret.saleId && i.Sale_ID === ret.saleId) || i.Product_ID === ret.productId);
                        if (itm) {
                            itm.Returned_Qty = ret.totalReturnedPcs;
                            itm.Remaining_Qty = ret.remainingPcs;
                            itm.isFullyReturned = ret.remainingPcs <= 0;
                        }
                    });
                } else {
                    items.forEach(ret => {
                        const itm = currentReturnInvoiceData.items.find(i => (ret.saleId && i.Sale_ID === ret.saleId) || i.Product_ID === ret.productId);
                        if (itm) {
                            itm.Returned_Qty = (itm.Returned_Qty || 0) + ret.returnQty;
                            itm.Remaining_Qty = Math.max(0, itm.Quantity - itm.Returned_Qty);
                            itm.isFullyReturned = itm.Remaining_Qty <= 0;
                        }
                    });
                }

                renderSalesReturnItems();

                // Show top banner
                const banner = document.getElementById('salesRetBannerMsg');
                if (banner) {
                    banner.style.display = 'block';
                    banner.innerHTML = `
                        <div class="sales-ret-banner-box">
                            <div style="display: flex; align-items: center; gap: 10px;">
                                <span class="sales-ret-banner-icon">
                                    <i class="fas fa-check"></i>
                                </span>
                                <div>
                                    <div class="sales-ret-banner-title">Sales Return Processed Successfully!</div>
                                    <div class="sales-ret-banner-desc">
                                        Total Returned: <strong>${formatBD(totalReturnedPcsCount)} pcs</strong> across ${items.length} items | Total Refund / Credit: <strong>৳${formatBD(res.refund, 2)}</strong>.
                                    </div>
                                </div>
                            </div>
                            <span class="sales-ret-banner-tag">
                                Stock Restocked
                            </span>
                        </div>`;
                }

                showAlertModal("Return Processed", 
                    `Successfully processed sales return for ${formatBD(totalReturnedPcsCount)} pcs!\n\n` +
                    `• Total Refund / Due Adjustment: ৳${formatBD(res.refund, 2)}\n` +
                    `• Product stocks have been restocked to warehouse inventory.\n` +
                    `• All returned pieces and remaining counts updated.`
                );

                if (window.loadPosRecentSales) loadPosRecentSales();
                if (window.loadDashboardData) loadDashboardData();
                if (window.loadInventoryData) loadInventoryData();
                if (window.loadCustomerData) loadCustomerData();
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to process return.");
            }
        })
        .withFailureHandler(err => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to process return.");
        })
        .processBulkSalesReturn({ 
            invoiceNo: currentReturnInvoiceData.items[0].Invoice_No || currentReturnInvoiceData.invoiceNo, 
            customerId: currentReturnInvoiceData.customerId, 
            items 
        });
};

// PURCHASE RETURNS
let currentPurchaseReturnData = null;

window.initPurchaseReturnsView = function() {
    const inputEl = document.getElementById('purchRetSearchInput');
    if (inputEl && !inputEl.value.trim()) {
        inputEl.value = 'PU0002';
    }
};

window.fetchPurchaseForReturn = function() {
    const inputEl = document.getElementById('purchRetSearchInput');
    const pId = inputEl?.value?.trim();
    if (!pId) return showAlertModal("Validation", "Please enter a Purchase ID (e.g. PU0002).");

    const btn = document.getElementById('btnSearchPurchReturn');
    const origText = btn ? btn.innerHTML : '<i class="fas fa-search"></i> Search';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Searching...';
    }

    google.script.run
        .withSuccessHandler(res => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origText;
            }
            if (res && res.success && res.data) {
                currentPurchaseReturnData = res.data;
                const resultArea = document.getElementById('purchaseReturnResultArea');
                if (resultArea) resultArea.style.display = 'block';

                const suppEl = document.getElementById('purchRetDispSupplier');
                if (suppEl) suppEl.textContent = res.data.supplierName || 'Armanitola';

                const dateEl = document.getElementById('purchRetDispDate');
                if (dateEl) dateEl.textContent = res.data.formattedDate || '8/31/2026';

                const statusEl = document.getElementById('purchRetDispStatus');
                if (statusEl) statusEl.textContent = res.data.status || 'In Stock';

                const banner = document.getElementById('purchRetBannerMsg');
                if (banner) banner.style.display = 'none';

                renderPurchaseReturnItems();
            } else {
                showAlertModal("Not Found", (res && res.error) || "Purchase ID not found.");
            }
        })
        .withFailureHandler(err => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origText;
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to fetch purchase details.");
        })
        .getPurchaseDetailsForReturn(pId);
};

window.renderPurchaseReturnItems = function() {
    const container = document.getElementById('purchaseReturnItemList');
    if (!container || !currentPurchaseReturnData || !currentPurchaseReturnData.items) return;

    if (!currentPurchaseReturnData.items.length) {
        container.innerHTML = '<div class="purch-ret-empty-msg">No items found in this purchase order.</div>';
        return;
    }

    const isViewer = window.isViewerRole();

    container.innerHTML = currentPurchaseReturnData.items.map((item, idx) => {
        const isCompleted = item.remainingQty <= 0;
        return `
        <div class="purch-ret-item-card">
            <div style="min-width: 0; flex: 1;">
                <h4 class="purch-ret-item-title">${escapeHtml(item.productName)}</h4>
                <div class="purch-ret-item-meta">
                    <span>Batch: <strong class="purch-ret-meta-val">${escapeHtml(item.batchNo)}</strong></span>
                    <span class="purch-ret-meta-sep">|</span>
                    <span>Unit Cost: <strong class="purch-ret-meta-val">৳${formatBD(item.unitPrice, 2)}</strong></span>
                    <span class="purch-ret-meta-sep">|</span>
                    <span>Purchased Qty: <strong class="purch-ret-qty-val">${formatBD(item.quantity)}</strong></span>
                    ${item.returnedQty > 0 ? `
                        <span class="purch-ret-meta-sep">|</span>
                        <span class="purch-ret-badge-returned">
                            <i class="fas fa-undo"></i> Returned: ${formatBD(item.returnedQty)} pcs
                        </span>
                        <span class="purch-ret-badge-remaining">
                            Remaining: ${formatBD(item.remainingQty)} pcs
                        </span>
                    ` : ''}
                </div>
            </div>

            <div style="display: flex; align-items: center; gap: 12px; flex-shrink: 0;">
                ${isCompleted ? `
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span class="purch-ret-badge-completed">
                            <i class="fas fa-check-circle"></i> All ${formatBD(item.returnedQty)} pcs Returned
                        </span>
                    </div>
                ` : `
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <label class="purch-ret-input-label">RETURN QTY:</label>
                        <input type="number" id="purch_ret_qty_${idx}" class="form-control purch-ret-qty-input" value="0" min="0" max="${item.remainingQty}" ${isViewer ? 'disabled style="cursor:not-allowed;opacity:0.5;" title="Permission Denied: Viewers cannot take returns"' : ''}>
                    </div>
                    <button type="button" class="btn btn-primary btn-purch-ret-action" id="btn_submit_purch_ret_${idx}" onclick="submitSinglePurchaseItemReturn(${idx})" ${isViewer ? 'disabled style="cursor:not-allowed;opacity:0.4;" title="Permission Denied: Viewers cannot take returns"' : ''}>
                        <i class="fas fa-undo-alt"></i> Return
                    </button>
                `}
            </div>
        </div>`;
    }).join('');

    if (window.applyRolePermissions) window.applyRolePermissions();
};

window.submitSinglePurchaseItemReturn = function(itemIdx) {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot take primary or purchase returns.");
    }
    if (!currentPurchaseReturnData || !currentPurchaseReturnData.items) return;
    const item = currentPurchaseReturnData.items[itemIdx];
    if (!item) return;

    const qtyInp = document.getElementById('purch_ret_qty_' + itemIdx);
    const returnQty = parseFloat(qtyInp?.value) || 0;

    if (returnQty <= 0) {
        return showAlertModal("Validation", "Please enter a valid return quantity greater than 0.");
    }

    if (returnQty > item.remainingQty) {
        return showAlertModal("Quantity Exceeded", `You can return at most ${formatBD(item.remainingQty)} pcs for this item.`);
    }

    const btn = document.getElementById('btn_submit_purch_ret_' + itemIdx);
    const origHtml = btn ? btn.innerHTML : '<i class="fas fa-undo-alt"></i> Return';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing...';
    }

    const payload = {
        purchaseId: item.purchaseId || currentPurchaseReturnData.purchaseId,
        productId: item.productId,
        productName: item.productName,
        batchNo: item.batchNo,
        warehouseId: item.warehouseId,
        returnQty: returnQty,
        unitPrice: item.unitPrice,
        totalPurchased: item.quantity
    };

    google.script.run
        .withSuccessHandler(res => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            if (res && res.success) {
                // Update local state
                item.returnedQty = res.totalReturnedPcs;
                item.remainingQty = res.remainingPcs;
                item.isFullyReturned = res.remainingPcs <= 0;

                // Re-render items to show exact updated counts
                renderPurchaseReturnItems();

                // Show prominent success notification banner
                const banner = document.getElementById('purchRetBannerMsg');
                if (banner) {
                    banner.style.display = 'block';
                    banner.innerHTML = `
                        <div class="purch-ret-banner-box">
                            <div style="display: flex; align-items: center; gap: 10px;">
                                <span class="purch-ret-banner-icon">
                                    <i class="fas fa-check"></i>
                                </span>
                                <div>
                                    <div class="purch-ret-banner-title">Purchase Return Successful!</div>
                                    <div class="purch-ret-banner-desc">
                                        Returned: <strong>${formatBD(res.returnedQty)} pcs</strong> of ${escapeHtml(item.productName)}. 
                                        Total Returned to Supplier: <strong class="purch-ret-banner-bold">${formatBD(res.totalReturnedPcs)} pcs</strong> 
                                        (Remaining: <strong>${formatBD(res.remainingPcs)} pcs</strong>).
                                    </div>
                                </div>
                            </div>
                            <span class="purch-ret-banner-tag">
                                Stock Deducted
                            </span>
                        </div>`;
                }

                // Show Modal Alert for completion confirmation
                showAlertModal("Purchase Return Completed", 
                    `Successfully returned ${formatBD(res.returnedQty)} pcs of ${item.productName} to supplier!\n\n` +
                    `• Total Returned: ${formatBD(res.totalReturnedPcs)} pcs\n` +
                    `• Remaining Stock: ${formatBD(res.remainingPcs)} pcs\n\n` +
                    `Inventory ledger has been updated and warehouse stock has been deducted.`
                );

                if (window.loadInventoryData) loadInventoryData();
                if (window.loadDashboardData) loadDashboardData();
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to process purchase return.");
            }
        })
        .withFailureHandler(err => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to process purchase return.");
        })
        .processPurchaseReturn(payload);
};

// DEPOSITS & CASH SETTLEMENT
window.updateDepositDestinations = function() {
    const depType = document.getElementById('dep_type')?.value || 'Bank Deposit';
    const depDest = document.getElementById('dep_destination');
    if (!depDest) return;

    if (depType === 'Expense / Other' || depType.includes('Expense')) {
        google.script.run.withSuccessHandler(categories => {
            const activeCats = (categories || []).filter(c => (c.Status || c.status || 'Active') === 'Active');
            if (activeCats.length > 0) {
                depDest.innerHTML = activeCats.map(c => {
                    const name = c.Category_Name || c.category_name;
                    return `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`;
                }).join('');
            } else {
                depDest.innerHTML = `
                    <option value="Shop Rent">Shop Rent</option>
                    <option value="Staff Salary">Staff Salary</option>
                    <option value="Electricity & Utilities">Electricity & Utilities</option>
                    <option value="Transport & Delivery">Transport & Delivery</option>
                    <option value="Office Stationary & Tea">Office Stationary & Tea</option>
                `;
            }
        }).getData('Settings_Expense_Categories');
    } else {
        google.script.run.withSuccessHandler(banks => {
            const activeBanks = (banks || []).filter(b => (b.Status || b.status || 'Active') === 'Active');
            if (activeBanks.length > 0) {
                depDest.innerHTML = activeBanks.map(b => {
                    const name = b.Bank_Name || b.bank_name;
                    return `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`;
                }).join('');
            } else {
                depDest.innerHTML = `<option value="Cash / Other">Cash / Other</option>`;
            }
        }).getData('Settings_Banks');
    }
};

window.updateLiveCashSummary = function() {
    google.script.run.withSuccessHandler(res => {
        if (!res || !res.success) return;
        const d = res.data || {};
        const formattedCashInHand = '৳ ' + formatBD(d.cashInHand || 0);
        const formattedTotalCollection = '৳ ' + formatBD((d.totalCollection !== undefined ? d.totalCollection : d.totalInflow) || 0);

        // Sales POS Page Live Cash in Hand
        const posCashEl = document.getElementById('posLiveCashInHand');
        if (posCashEl) posCashEl.textContent = formattedCashInHand;

        // Quick Sale Modal Live Cash in Hand
        const qsCashEl = document.getElementById('qsLiveCashInHand');
        if (qsCashEl) qsCashEl.textContent = formattedCashInHand;

        // Dashboard Live Cash in Hand & Total Collection
        const dashCashEl = document.getElementById('dash_cash_in_hand');
        if (dashCashEl) dashCashEl.textContent = formattedCashInHand;

        const dashCollEl = document.getElementById('dash_total_collection');
        if (dashCollEl) dashCollEl.textContent = formattedTotalCollection;

        // Cash Book / Deposits View
        const cashHandVal = document.getElementById('cash_in_hand_val');
        if (cashHandVal) cashHandVal.textContent = formattedCashInHand;

        const cashCollVal = document.getElementById('cash_total_collected_val');
        if (cashCollVal) cashCollVal.textContent = formattedTotalCollection;

        const openEl = document.getElementById('cash_opening_val');
        if (openEl) openEl.textContent = '৳ ' + formatBD(d.openingCash || 0);

        const bnkEl = document.getElementById('cash_total_banked_val');
        if (bnkEl) bnkEl.textContent = '৳ ' + formatBD(d.bankDeposits || 0);

        const expEl = document.getElementById('cash_total_expenses_val');
        if (expEl) expEl.textContent = '৳ ' + formatBD(d.otherDisbursed || 0);
    }).getCashSummary();
};

window.loadDepositsView = function() {
    const depDate = document.getElementById('dep_date');
    if (depDate && !depDate.value) {
        depDate.value = new Date().toISOString().split('T')[0];
    }

    updateLiveCashSummary();

    google.script.run.withSuccessHandler(res => {
        if (res.success) {
            const d = res.data;
            const openEl = document.getElementById('cash_opening_val');
            if (openEl) openEl.textContent = '৳ ' + formatBD(d.openingCash);
            const handEl = document.getElementById('cash_in_hand_val');
            if (handEl) handEl.textContent = '৳ ' + formatBD(d.cashInHand);
            const collEl = document.getElementById('cash_total_collected_val');
            if (collEl) collEl.textContent = '৳ ' + formatBD(d.totalInflow);
            const bnkEl = document.getElementById('cash_total_banked_val');
            if (bnkEl) bnkEl.textContent = '৳ ' + formatBD(d.bankDeposits);
            const expEl = document.getElementById('cash_total_expenses_val');
            if (expEl) expEl.textContent = '৳ ' + formatBD(d.otherDisbursed);
        }
    }).getCashSummary();

    updateDepositDestinations();

    google.script.run.withSuccessHandler(res => {
        const tbody = document.getElementById('depositsHistoryTableBody');
        const isViewer = window.isViewerRole();
        if (tbody) {
            tbody.innerHTML = (res.data || []).map(d => `
                <tr>
                    <td>${d.Date ? String(d.Date).split('T')[0] : ''}</td>
                    <td><strong>${d.Deposit_ID}</strong></td>
                    <td><span class="badge ${d.Deposit_Type.includes('Expense') ? 'badge-warning' : 'badge-success'}">${d.Deposit_Type}</span></td>
                    <td><strong>${escapeHtml(d.Destination)}</strong></td>
                    <td>${d.Slip_No || '-'}</td>
                    <td><strong>৳ ${formatBD(d.Amount)}</strong></td>
                    <td>${escapeHtml(d.Note || '')}</td>
                    <td>${d.Created_By || ''}</td>
                    <td style="text-align:center;">
                        <button class="btn-icon btn-delete" ${isViewer ? 'disabled style="cursor:not-allowed;opacity:0.35;" title="Permission Denied: Viewers cannot delete deposit entries"' : `onclick="google.script.run.withSuccessHandler(loadDepositsView).deleteDeposit('${d.Deposit_ID}')"`}><i class="fas fa-trash"></i></button>
                    </td>
                </tr>`).join('');
        }
        if (window.applyRolePermissions) window.applyRolePermissions();
    }).getDepositsData();
};

window.submitDepositEntry = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot save new deposit or expense entries.");
    }
    const slipEl = document.getElementById('dep_slip_no');
    const amountEl = document.getElementById('dep_amount');
    const noteEl = document.getElementById('dep_note');
    const dateEl = document.getElementById('dep_date');
    const typeEl = document.getElementById('dep_type');
    const destEl = document.getElementById('dep_destination');

    const amountVal = parseFloat(amountEl?.value) || 0;
    if (amountVal <= 0) {
        return showAlertModal("Invalid Amount", "Please enter a valid deposit amount greater than 0.");
    }

    const payload = {
        date: dateEl?.value || new Date().toISOString().split('T')[0],
        depositType: typeEl?.value || 'Bank Deposit',
        destination: destEl?.value || '',
        slipNo: slipEl?.value ? slipEl.value.trim() : '',
        amount: amountVal,
        note: noteEl?.value ? noteEl.value.trim() : ''
    };

    const saveBtn = document.querySelector("button[onclick*='submitDepositEntry']");
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
    }

    google.script.run
        .withSuccessHandler(res => {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = '<i class="fas fa-save"></i> Save Deposit';
            }
            if (res && res.success) {
                showAlertModal("Saved", `Deposit recorded successfully.`);
                // Reset Slip / Voucher No, Amount (to blank), and Note
                if (slipEl) slipEl.value = '';
                if (amountEl) amountEl.value = '';
                if (noteEl) noteEl.value = '';

                loadDepositsView();
                updateLiveCashSummary();
            } else {
                showAlertModal("Error", (res && res.error) || "Could not save deposit.");
            }
        })
        .withFailureHandler(err => {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = '<i class="fas fa-save"></i> Save Deposit';
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to record deposit.");
        })
        .saveDeposit(payload);
};

// REPORTS
window.onReportTypeChange = function() {
    const type = document.getElementById('rptTypeSelect')?.value || 'category_brand_sales';
    const custFilterGroup = document.getElementById('rptCustomerFilterGroup');
    if (custFilterGroup) {
        if (type === 'category_brand_sales' || type === 'sales_detailed' || type === 'collection') {
            custFilterGroup.style.display = 'block';
        } else {
            custFilterGroup.style.display = 'none';
        }
    }

    const header = document.getElementById('reportHeader');
    const content = document.getElementById('reportContent');
    const countEl = document.getElementById('rpt_count');
    const totalEl = document.getElementById('rpt_total');
    const periodEl = document.getElementById('rpt_period');

    if (header) header.innerHTML = '';
    if (content) {
        content.innerHTML = '<tr><td colspan="12" class="text-center report-loading-cell"><i class="fas fa-filter" style="margin-right: 8px; color: var(--primary);"></i> Filters changed. Click <strong>Generate</strong> to generate this report.</td></tr>';
    }
    if (countEl) countEl.textContent = '-';
    if (totalEl) totalEl.textContent = '৳ 0.00';
    if (periodEl) periodEl.textContent = '-';
};

window.initReportsView = function() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const today = `${year}-${month}-${day}`;

    // Set intelligent date range defaulting to 35 days ago to cover recent transactions
    const d35 = new Date(now.getTime() - (35 * 24 * 60 * 60 * 1000));
    const defaultStart = `${d35.getFullYear()}-${String(d35.getMonth() + 1).padStart(2, '0')}-${String(d35.getDate()).padStart(2, '0')}`;

    const s = document.getElementById('rptStartDate');
    if (s && !s.value) s.value = defaultStart;
    const e = document.getElementById('rptEndDate');
    if (e && !e.value) e.value = today;
    const t = document.getElementById('rptTypeSelect');
    if (t && !t.value) t.value = 'category_brand_sales';

    const custFilterGroup = document.getElementById('rptCustomerFilterGroup');
    if (custFilterGroup) {
        custFilterGroup.style.display = 'block';
    }

    // Do NOT auto-generate report on page open. Wait until user clicks "Generate" button.
    const header = document.getElementById('reportHeader');
    const content = document.getElementById('reportContent');
    const countEl = document.getElementById('rpt_count');
    const totalEl = document.getElementById('rpt_total');
    const periodEl = document.getElementById('rpt_period');

    if (header) header.innerHTML = '';
    if (content) {
        content.innerHTML = '<tr><td colspan="12" class="text-center report-loading-cell"><i class="fas fa-chart-line" style="margin-right: 8px; color: var(--primary);"></i> Select filters and click <strong>Generate</strong> to view the report.</td></tr>';
    }
    if (countEl) countEl.textContent = '-';
    if (totalEl) totalEl.textContent = '৳ 0.00';
    if (periodEl) periodEl.textContent = '-';
};

// Auto-fill report dates with current date on initial load
if (typeof document !== 'undefined') {
    const initReportDates = function() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const today = `${year}-${month}-${day}`;
        const d35 = new Date(now.getTime() - (35 * 24 * 60 * 60 * 1000));
        const defaultStart = `${d35.getFullYear()}-${String(d35.getMonth() + 1).padStart(2, '0')}-${String(d35.getDate()).padStart(2, '0')}`;
        const s = document.getElementById('rptStartDate');
        if (s && !s.value) s.value = defaultStart;
        const e = document.getElementById('rptEndDate');
        if (e && !e.value) e.value = today;
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initReportDates);
    } else {
        initReportDates();
    }
}

window.generateAnalyticalReport = function() {
    const today = (function() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    })();
    const type = document.getElementById('rptTypeSelect')?.value || 'category_brand_sales';
    const start = document.getElementById('rptStartDate')?.value || today;
    const end = document.getElementById('rptEndDate')?.value || today;

    const periodEl = document.getElementById('rpt_period');
    if (periodEl) {
        periodEl.textContent = (type === 'stock') ? 'Current Stock' : ((start && end) ? `${start} to ${end}` : 'All Time');
    }

    if (type === 'category_brand_sales') {
        const customerSearch = document.getElementById('rptCustomerSearch')?.value || '';
        google.script.run.withSuccessHandler(res => {
            const countEl = document.getElementById('rpt_count');
            const totalEl = document.getElementById('rpt_total');

            if (!res || !res.categoriesGroup || Object.keys(res.categoriesGroup).length === 0) {
                document.getElementById('reportHeader').innerHTML = '';
                document.getElementById('reportContent').innerHTML = '<tr><td colspan="7" class="text-center report-loading-cell" style="color: var(--danger);"><i class="fas fa-exclamation-circle" style="margin-right: 6px;"></i> No sales records found for selected filters.</td></tr>';
                if (countEl) countEl.textContent = '0 Items';
                if (totalEl) totalEl.textContent = '৳ 0.00';
                return;
            }

            // Header
            document.getElementById('reportHeader').innerHTML = `
                <tr class="rpt-header-row">
                    <th class="rpt-th" style="text-align: left;">CATEGORY</th>
                    <th class="rpt-th" style="text-align: left;">BRAND</th>
                    <th class="rpt-th" style="text-align: left;">CODE</th>
                    <th class="rpt-th" style="text-align: left;">PRODUCT NAME</th>
                    <th class="rpt-th" style="text-align: center;">PACK</th>
                    <th class="rpt-th" style="text-align: center;">TOTAL SOLD</th>
                    <th class="rpt-th" style="text-align: right;">SALES VALUE (৳)</th>
                </tr>
            `;

            let rowsHtml = '';
            let rowIndex = 0;

            Object.values(res.categoriesGroup).forEach(cat => {
                Object.values(cat.brands).forEach(br => {
                    br.items.forEach(item => {
                        const rowClass = (rowIndex % 2 === 0) ? 'rpt-row-even' : 'rpt-row-odd';
                        rowIndex++;
                        const ctnPcsDisplay = item.loosePcs > 0 
                            ? `<span class="rpt-cell-wh">${item.ctn}c ${item.loosePcs}p</span> <span class="rpt-cell-total-stock">(${item.pcs})</span>`
                            : `<span class="rpt-cell-wh">${item.ctn}</span> <span class="rpt-cell-total-stock">(${item.pcs})</span>`;

                        rowsHtml += `
                            <tr class="rpt-row ${rowClass}">
                                <td style="text-align: left;">${escapeHtml(item.category)}</td>
                                <td style="text-align: left;">${escapeHtml(item.brand)}</td>
                                <td class="rpt-cell-code" style="text-align: left;">${escapeHtml(item.code)}</td>
                                <td class="rpt-cell-name" style="text-align: left;">${escapeHtml(item.name)}</td>
                                <td class="rpt-cell-pack" style="text-align: center;">${item.pack}</td>
                                <td style="text-align: center; white-space: nowrap;">${ctnPcsDisplay}</td>
                                <td class="rpt-cell-value" style="text-align: right; white-space: nowrap;">৳ ${formatBD(item.value, 2)}</td>
                            </tr>
                        `;
                    });

                    // Brand Subtotal Row
                    rowsHtml += `
                        <tr class="rpt-subtotal-brand">
                            <td colspan="5" style="padding: 10px 14px; font-weight: 700; text-align: right;">${escapeHtml(br.name)} Subtotal:</td>
                            <td style="padding: 10px 14px; font-weight: 800; text-align: center; white-space: nowrap;">${br.totalCtn} (${br.totalPcs})</td>
                            <td style="padding: 10px 14px; font-weight: 800; text-align: right; white-space: nowrap;">৳ ${formatBD(br.totalValue, 2)}</td>
                        </tr>
                    `;
                });

                // Category Subtotal Row
                rowsHtml += `
                    <tr class="rpt-subtotal-cat">
                        <td colspan="5" style="padding: 11px 14px; font-weight: 800; text-align: right;">${escapeHtml(cat.name)} Subtotal:</td>
                        <td style="padding: 11px 14px; font-weight: 800; text-align: center; white-space: nowrap;">${cat.totalCtn} (${cat.totalPcs})</td>
                        <td style="padding: 11px 14px; font-weight: 800; text-align: right; white-space: nowrap;">৳ ${formatBD(cat.totalValue, 2)}</td>
                    </tr>
                `;
            });

            // Grand Total Row
            rowsHtml += `
                <tr class="rpt-subtotal-grand">
                    <td colspan="5" style="padding: 13px 14px; font-weight: 900; text-align: right; letter-spacing: 0.03em;">GRAND TOTAL:</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: center; white-space: nowrap;">${res.totals.grandCtn} (${res.totals.grandPcs})</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: right; white-space: nowrap;">৳ ${formatBD(res.totals.grandTotal, 2)}</td>
                </tr>
            `;

            document.getElementById('reportContent').innerHTML = rowsHtml;

            if (countEl) countEl.textContent = `${res.totals.count} Items`;
            if (totalEl) totalEl.textContent = '৳ ' + formatBD(res.totals.grandTotal, 2);
            if (periodEl) periodEl.textContent = res.totals.period || `${start} to ${end}`;
        }).getCategoryBrandSalesReport(start, end, customerSearch);
    } else if (type === 'sales_detailed') {
        const customerSearch = document.getElementById('rptCustomerSearch')?.value || '';
        google.script.run.withSuccessHandler(res => {
            const countEl = document.getElementById('rpt_count');
            const totalEl = document.getElementById('rpt_total');

            if (!res || !res.rows || res.rows.length === 0) {
                document.getElementById('reportHeader').innerHTML = '';
                document.getElementById('reportContent').innerHTML = '<tr><td colspan="10" class="text-center report-loading-cell" style="color: var(--danger);"><i class="fas fa-exclamation-circle" style="margin-right: 6px;"></i> No sales records found for selected filters.</td></tr>';
                if (countEl) countEl.textContent = '0 Invoices';
                if (totalEl) totalEl.textContent = '৳ 0.00';
                return;
            }

            document.getElementById('reportHeader').innerHTML = `
                <tr class="rpt-header-row">
                    <th class="rpt-th" style="text-align: left;">DATE</th>
                    <th class="rpt-th" style="text-align: left;">INVOICE / MEMO</th>
                    <th class="rpt-th" style="text-align: left;">CUSTOMER</th>
                    <th class="rpt-th" style="text-align: left;">CATEGORY / BRAND</th>
                    <th class="rpt-th" style="text-align: left;">PRODUCT NAME</th>
                    <th class="rpt-th" style="text-align: center;">PACK</th>
                    <th class="rpt-th" style="text-align: center;">QTY (CTN / PCS)</th>
                    <th class="rpt-th" style="text-align: right;">RATE (৳)</th>
                    <th class="rpt-th" style="text-align: right;">TOTAL (৳)</th>
                    <th class="rpt-th" style="text-align: center;">MODE</th>
                </tr>
            `;

            let rowsHtml = '';
            res.rows.forEach((r, idx) => {
                const rowClass = (idx % 2 === 0) ? 'rpt-row-even' : 'rpt-row-odd';
                const ctnDisplay = r.loosePcs > 0 
                    ? `<span class="rpt-cell-wh">${r.ctn}c ${r.loosePcs}p</span> <span class="rpt-cell-total-stock">(${r.qty})</span>`
                    : `<span class="rpt-cell-wh">${r.ctn}</span> <span class="rpt-cell-total-stock">(${r.qty})</span>`;

                rowsHtml += `
                    <tr class="rpt-row ${rowClass}">
                        <td style="text-align: left; white-space: nowrap;">${escapeHtml(r.date)}</td>
                        <td class="rpt-cell-code" style="text-align: left; white-space: nowrap;">
                            <strong>${escapeHtml(r.invoiceNo)}</strong>
                            ${r.memoNo && r.memoNo !== '-' ? `<span style="font-size: 0.75rem; color: #64748b; display: block;">Memo: ${escapeHtml(r.memoNo)}</span>` : ''}
                        </td>
                        <td class="rpt-cell-name" style="text-align: left;">${escapeHtml(r.customerName)}</td>
                        <td style="text-align: left; font-size: 0.8rem; color: #64748b;">
                            <span style="font-weight: 600; color: var(--text-heading);">${escapeHtml(r.category)}</span><br>
                            <span>${escapeHtml(r.brand)}</span>
                        </td>
                        <td class="rpt-cell-name" style="text-align: left;">
                            ${escapeHtml(r.productName)}
                            <span style="font-size: 0.72rem; color: #94a3b8; display: block;">${escapeHtml(r.productId)}</span>
                        </td>
                        <td class="rpt-cell-pack" style="text-align: center;">${r.pack}</td>
                        <td style="text-align: center; white-space: nowrap;">${ctnDisplay}</td>
                        <td style="text-align: right; white-space: nowrap;">৳ ${formatBD(r.salePrice, 2)}</td>
                        <td class="rpt-cell-value" style="text-align: right; white-space: nowrap;">৳ ${formatBD(r.net, 2)}</td>
                        <td style="text-align: center;">
                            <span class="badge ${String(r.paymentType).toLowerCase().includes('cash') ? 'badge-success' : 'badge-warning'}" style="font-size: 0.75rem; padding: 2px 8px; border-radius: 6px;">
                                ${escapeHtml(r.paymentType)}
                            </span>
                        </td>
                    </tr>
                `;
            });

            // Grand Total Row
            rowsHtml += `
                <tr class="rpt-subtotal-grand">
                    <td colspan="6" style="padding: 13px 14px; font-weight: 900; text-align: right; letter-spacing: 0.03em;">GRAND TOTAL (${res.totals.invoicesCount} Invoices, ${res.totals.count} Items):</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: center; white-space: nowrap;">${res.totals.totalPcs} Pcs</td>
                    <td></td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: right; white-space: nowrap;">৳ ${formatBD(res.totals.grandTotal, 2)}</td>
                    <td style="font-size: 0.75rem; text-align: center; font-weight: 700; color: #64748b;">
                        Cash: ৳ ${formatBD(res.totals.cashTotal, 0)}<br>Credit: ৳ ${formatBD(res.totals.creditTotal, 0)}
                    </td>
                </tr>
            `;

            document.getElementById('reportContent').innerHTML = rowsHtml;

            if (countEl) countEl.textContent = `${res.totals.invoicesCount} Invoices (${res.totals.count} Rows)`;
            if (totalEl) totalEl.textContent = '৳ ' + formatBD(res.totals.grandTotal, 2);
            if (periodEl) periodEl.textContent = res.totals.period || `${start} to ${end}`;
        }).getDetailedSalesReport(start, end, customerSearch);
    } else if (type === 'daily_sales') {
        google.script.run.withSuccessHandler(res => {
            const countEl = document.getElementById('rpt_count');
            const totalEl = document.getElementById('rpt_total');

            if (!res || !res.rows || res.rows.length === 0) {
                document.getElementById('reportHeader').innerHTML = '';
                document.getElementById('reportContent').innerHTML = '<tr><td colspan="8" class="text-center report-loading-cell" style="color: var(--danger);"><i class="fas fa-exclamation-circle" style="margin-right: 6px;"></i> No sales recorded in this date range.</td></tr>';
                if (countEl) countEl.textContent = '0 Days';
                if (totalEl) totalEl.textContent = '৳ 0.00';
                return;
            }

            document.getElementById('reportHeader').innerHTML = `
                <tr class="rpt-header-row">
                    <th class="rpt-th" style="text-align: left;">DATE</th>
                    <th class="rpt-th" style="text-align: center;">INVOICES</th>
                    <th class="rpt-th" style="text-align: center;">ITEMS COUNT</th>
                    <th class="rpt-th" style="text-align: center;">TOTAL UNITS (PCS)</th>
                    <th class="rpt-th" style="text-align: right;">GROSS SALES (৳)</th>
                    <th class="rpt-th" style="text-align: right;">DISCOUNT (৳)</th>
                    <th class="rpt-th" style="text-align: right;">NET SALES (৳)</th>
                    <th class="rpt-th" style="text-align: right;">CASH / CREDIT</th>
                </tr>
            `;

            let rowsHtml = '';
            res.rows.forEach((r, idx) => {
                const rowClass = (idx % 2 === 0) ? 'rpt-row-even' : 'rpt-row-odd';
                rowsHtml += `
                    <tr class="rpt-row ${rowClass}">
                        <td style="text-align: left; font-weight: 700;">${escapeHtml(r.date)}</td>
                        <td style="text-align: center; font-weight: 700;">${r.invoiceCount}</td>
                        <td style="text-align: center;">${r.itemsCount}</td>
                        <td class="rpt-cell-total-stock" style="text-align: center;">${r.totalQty}</td>
                        <td style="text-align: right;">৳ ${formatBD(r.totalGross, 2)}</td>
                        <td style="text-align: right; color: var(--danger);">${r.totalDiscount > 0 ? '৳ ' + formatBD(r.totalDiscount, 2) : '-'}</td>
                        <td class="rpt-cell-value" style="text-align: right; font-weight: 800;">৳ ${formatBD(r.netTotal, 2)}</td>
                        <td style="text-align: right; font-size: 0.8rem;">
                            <span style="color: var(--success); font-weight: 600;">Cash: ৳ ${formatBD(r.cashTotal, 0)}</span><br>
                            <span style="color: #64748b;">Credit: ৳ ${formatBD(r.creditTotal, 0)}</span>
                        </td>
                    </tr>
                `;
            });

            // Grand Total Row
            rowsHtml += `
                <tr class="rpt-subtotal-grand">
                    <td style="padding: 13px 14px; font-weight: 900; text-align: left;">GRAND TOTAL (${res.rows.length} Days):</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: center;">${res.totals.invoicesCount}</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: center;">${res.totals.count}</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: center;">${res.totals.totalPcs}</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: right;">৳ ${formatBD(res.totals.totalGross, 2)}</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: right; color: var(--danger);">${res.totals.totalDiscount > 0 ? '৳ ' + formatBD(res.totals.totalDiscount, 2) : '-'}</td>
                    <td style="padding: 13px 14px; font-weight: 900; text-align: right;">৳ ${formatBD(res.totals.grandTotal, 2)}</td>
                    <td style="padding: 13px 14px; font-weight: 800; text-align: right; font-size: 0.8rem;">
                        <span style="color: var(--success);">৳ ${formatBD(res.totals.cashTotal, 0)}</span> / <span style="color: #64748b;">৳ ${formatBD(res.totals.creditTotal, 0)}</span>
                    </td>
                </tr>
            `;

            document.getElementById('reportContent').innerHTML = rowsHtml;

            if (countEl) countEl.textContent = `${res.rows.length} Days (${res.totals.invoicesCount} Invoices)`;
            if (totalEl) totalEl.textContent = '৳ ' + formatBD(res.totals.grandTotal, 2);
            if (periodEl) periodEl.textContent = res.totals.period || `${start} to ${end}`;
        }).getDailySalesSummaryReport(start, end);
    } else if (type === 'collection') {
        google.script.run.withSuccessHandler(res => {
            document.getElementById('reportHeader').innerHTML = `
                <tr class="rpt-header-row">
                    <th class="rpt-th" style="text-align: left;">Date</th>
                    <th class="rpt-th" style="text-align: left;">Customer</th>
                    <th class="rpt-th" style="text-align: left;">Memo</th>
                    ${(res.categories || []).map(c=>`<th class="rpt-th" style="text-align: center;">${escapeHtml(c)}</th>`).join('')}
                    <th class="rpt-th" style="text-align: right;">Total</th>
                </tr>
            `;
            document.getElementById('reportContent').innerHTML = (res.rows || []).map((r, idx) => `
                <tr class="rpt-row ${idx % 2 === 0 ? 'rpt-row-even' : 'rpt-row-odd'}">
                    <td style="padding: 12px 14px; text-align: left;">${escapeHtml(r.date)}</td>
                    <td style="padding: 12px 14px; text-align: left;"><strong class="rpt-cell-name">${escapeHtml(r.customerName)}</strong></td>
                    <td class="rpt-cell-code" style="padding: 12px 14px; text-align: left;">${escapeHtml(r.memoNo)}</td>
                    ${(res.categories || []).map(c=>`<td style="padding: 12px 14px; text-align: center;">${r.categories && r.categories[c] ? '৳ '+formatBD(r.categories[c], 2) : '-'}</td>`).join('')}
                    <td class="rpt-cell-value" style="padding: 12px 14px; text-align: right;"><strong>৳ ${formatBD(r.totalCollection, 2)}</strong></td>
                </tr>`).join('');
            document.getElementById('rpt_count').textContent = res.rows ? res.rows.length : 0;
            document.getElementById('rpt_total').textContent = '৳ ' + formatBD(res.grandTotal, 2);
        }).getCollectionReport(start, end);
    } else if (type === 'deposit_report') {
        google.script.run.withSuccessHandler(res => {
            document.getElementById('reportHeader').innerHTML = `
                <tr class="rpt-header-row">
                    <th class="rpt-th" style="text-align: left;">Date</th>
                    <th class="rpt-th" style="text-align: left;">Slip</th>
                    <th class="rpt-th" style="text-align: left;">Destination</th>
                    <th class="rpt-th" style="text-align: right;">Bank</th>
                    <th class="rpt-th" style="text-align: right;">Expense</th>
                    <th class="rpt-th" style="text-align: left;">Note</th>
                </tr>
            `;
            document.getElementById('reportContent').innerHTML = (res.rows || []).map((r, idx) => `
                <tr class="rpt-row ${idx % 2 === 0 ? 'rpt-row-even' : 'rpt-row-odd'}">
                    <td style="padding: 12px 14px; text-align: left;">${escapeHtml(r.date)}</td>
                    <td class="rpt-cell-code" style="padding: 12px 14px; text-align: left;">${escapeHtml(r.slipNo)}</td>
                    <td style="padding: 12px 14px; text-align: left;"><strong class="rpt-cell-name">${escapeHtml(r.destination)}</strong></td>
                    <td class="rpt-cell-value" style="padding: 12px 14px; text-align: right;">৳ ${formatBD(r.bankDeposit, 2)}</td>
                    <td style="padding: 12px 14px; text-align: right; color: var(--danger); font-weight: 700;">৳ ${formatBD(r.expenseOther, 2)}</td>
                    <td style="padding: 12px 14px; text-align: left;">${escapeHtml(r.note)}</td>
                </tr>`).join('');
            document.getElementById('rpt_count').textContent = res.rows ? res.rows.length : 0;
            document.getElementById('rpt_total').textContent = '৳ ' + formatBD(res.totals && res.totals.grandTotal, 2);
        }).getDepositReport(start, end);
    } else {
        // CURRENT STOCK REPORT - Multi-Warehouse Breakdown
        google.script.run.withSuccessHandler(res => {
            if (!res || (!res.rows && !res.data)) {
                document.getElementById('reportContent').innerHTML = '<tr><td colspan="10" class="text-center report-loading-cell" style="color: var(--danger);"><i class="fas fa-exclamation-circle" style="margin-right: 6px;"></i> No stock records found.</td></tr>';
                return;
            }

            const rows = res.rows || res.data || [];
            const rawWarehouses = res.warehouses || [
                { id: 'W001', name: 'MouloviBazar' },
                { id: 'W002', name: 'Begumganj 2' },
                { id: 'W003', name: 'Begumganj 3' },
                { id: 'W004', name: 'Armanitola' }
            ];

            // Normalize warehouses list
            const warehouses = rawWarehouses.map(w => ({
                id: String(w.id || w.Warehouse_ID || w.warehouse_id || '').trim(),
                name: String(w.name || w.Warehouse_Name || w.warehouse_name || w.id || '').trim()
            }));

            // Build dynamic header
            const headerHtml = `
                <tr class="rpt-header-row">
                    <th class="rpt-th" style="text-align: left;">CODE</th>
                    <th class="rpt-th" style="text-align: left;">PRODUCT NAME</th>
                    <th class="rpt-th" style="text-align: center;">PACK</th>
                    <th class="rpt-th" style="text-align: right;">COST</th>
                    ${warehouses.map(w => `
                        <th class="rpt-th" style="text-align: center;">
                            ${escapeHtml(w.name.toUpperCase())}
                        </th>
                    `).join('')}
                    <th class="rpt-th" style="text-align: center;">TOTAL STOCK</th>
                    <th class="rpt-th" style="text-align: right;">VALUE (৳)</th>
                </tr>
            `;
            document.getElementById('reportHeader').innerHTML = headerHtml;

            const formatWhStockCell = (qty, packSize) => {
                const totalPcs = parseFloat(qty) || 0;
                if (totalPcs === 0) return '0';
                const pack = parseInt(packSize) || 1;
                if (pack <= 1) return String(totalPcs);
                const c = Math.floor(totalPcs / pack);
                const p = Math.round(totalPcs % pack);
                if (p === 0) {
                    return `${c} (${totalPcs})`;
                } else {
                    return `${c}c ${p}p (${totalPcs})`;
                }
            };

            let grandTotalStock = 0;
            let grandTotalValue = 0;

            const rowsHtml = rows.map((r, idx) => {
                const code = r.code || r.Product_ID || r['Product ID'] || '';
                const name = r.name || r.Product_Name || r['Product Name'] || '';
                const pack = parseInt(r.pack || r.UPC || r.Pack_Size || r.Carton_Size || 1) || 1;
                const cost = parseFloat(r.cost !== undefined ? r.cost : (r.Unit_Price || r['Purchase Price'] || 0)) || 0;
                const whStockMap = r.warehouseStock || r.WarehouseStock || {};

                let computedTotalStock = 0;
                const whCells = warehouses.map(w => {
                    const wId = w.id;
                    const wName = w.name;
                    const qty = parseFloat(
                        whStockMap[wId] !== undefined ? whStockMap[wId] :
                        (whStockMap[wName] !== undefined ? whStockMap[wName] :
                        (whStockMap[wName.toLowerCase()] !== undefined ? whStockMap[wName.toLowerCase()] : 0))
                    ) || 0;
                    computedTotalStock += qty;
                    const cellFormatted = formatWhStockCell(qty, pack);
                    return `
                        <td class="rpt-cell-wh" style="text-align: center; white-space: nowrap;">
                            ${cellFormatted}
                        </td>
                    `;
                }).join('');

                const finalTotalStock = (r.totalStock !== undefined && r.totalStock > 0) ? r.totalStock : (computedTotalStock > 0 ? computedTotalStock : (parseFloat(r.Stock) || 0));
                const finalValue = r.value !== undefined ? r.value : (finalTotalStock * cost);
                const totalStockFormatted = formatWhStockCell(finalTotalStock, pack);

                grandTotalStock += finalTotalStock;
                grandTotalValue += finalValue;

                return `
                    <tr class="rpt-row ${idx % 2 === 0 ? 'rpt-row-even' : 'rpt-row-odd'}">
                        <td class="rpt-cell-code" style="white-space: nowrap; text-align: left;">
                            ${escapeHtml(code)}
                        </td>
                        <td class="rpt-cell-name" style="text-align: left;">
                            ${escapeHtml(name)}
                        </td>
                        <td class="rpt-cell-pack" style="text-align: center;">
                            ${pack}
                        </td>
                        <td style="text-align: right; white-space: nowrap;">
                            ৳${cost.toFixed(2)}
                        </td>
                        ${whCells}
                        <td class="rpt-cell-total-stock" style="text-align: center; white-space: nowrap;">
                            ${totalStockFormatted}
                        </td>
                        <td class="rpt-cell-value" style="text-align: right; white-space: nowrap;">
                            ৳ ${formatBD(finalValue, 2)}
                        </td>
                    </tr>
                `;
            }).join('');

            document.getElementById('reportContent').innerHTML = rowsHtml;

            // Summary cards
            const countEl = document.getElementById('rpt_count');
            const totalEl = document.getElementById('rpt_total');

            if (countEl) countEl.textContent = `${rows.length} Items`;
            if (totalEl) totalEl.textContent = '৳ ' + formatBD(grandTotalValue, 2);
            if (periodEl) {
                if (start && end) {
                    periodEl.textContent = `${start} to ${end}`;
                } else if (res.totals && res.totals.period) {
                    periodEl.textContent = res.totals.period;
                } else {
                    periodEl.textContent = 'Current Stock';
                }
            }
        }).generateStockReport(start, end);
    }
};

window.exportTableToExcel = function() {
    const table = document.getElementById("reportResultTable");
    if (!table) return;
    const blob = new Blob([table.outerHTML], { type: 'application/vnd.ms-excel' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Report_${new Date().toISOString().split('T')[0]}.xls`;
    a.click();
};

// UNIVERSAL LOOKUP
window.openDocLookupModal = function() {
    const modal = document.getElementById('docLookupModal');
    if (modal && modal.style) {
        modal.style.display = 'flex';
        setTimeout(() => {
            const inp = document.getElementById('docLookupInput');
            if (inp) inp.focus();
        }, 100);
    }
};

window.executeUniversalLookup = function() {
    const q = document.getElementById('docLookupInput')?.value.trim();
    if (!q) return;

    const emptyArea = document.getElementById('docLookupEmptyArea');
    const resultArea = document.getElementById('docLookupResultArea');

    if (emptyArea) {
        emptyArea.style.display = 'block';
        emptyArea.innerHTML = '<i class="fas fa-spinner fa-spin" style="font-size: 1.8rem; color: #3b82f6; margin-bottom: 8px; display: block;"></i> Searching database...';
    }
    if (resultArea) resultArea.style.display = 'none';

    google.script.run.withSuccessHandler(res => {
        if (res && res.success) {
            if (emptyArea) emptyArea.style.display = 'none';
            if (resultArea) {
                resultArea.style.display = 'block';
                resultArea.innerHTML = renderUniversalDocCard(res);
            }
        } else {
            if (emptyArea) {
                emptyArea.style.display = 'block';
                emptyArea.innerHTML = `<i class="fas fa-exclamation-circle" style="font-size: 2rem; color: #ef4444; margin-bottom: 8px; display: block;"></i> <span style="color: #ef4444; font-weight: 700;">Not Found:</span> No document found matching "${escapeHtml(q)}"`;
            }
            if (resultArea) resultArea.style.display = 'none';
        }
    }).findUniversalInvoice(q);
};

window.renderUniversalDocCard = function(res) {
    if (!res) return '';

    const formatMoney = (val) => {
        const num = parseFloat(val) || 0;
        return num.toFixed(2);
    };

    const formatDocDate = (d) => {
        if (!d) return 'N/A';
        try {
            const parts = String(d).split('T')[0].split('-');
            if (parts.length === 3) {
                return `${parseInt(parts[1], 10)}/${parseInt(parts[2], 10)}/${parts[0]}`;
            }
            return String(d);
        } catch(e) {
            return String(d);
        }
    };

    const isSales = res.type === 'Sales';
    const isPurchase = res.type === 'Purchase';
    const isExpense = res.type === 'Expense';

    let badgeClass = 'badge-doc-sales';
    let badgeIcon = 'fas fa-shopping-cart';
    let badgeText = res.title || 'Sales Invoice';

    if (isPurchase) {
        badgeIcon = 'fas fa-truck-loading';
        badgeClass = 'badge-doc-purchase';
        badgeText = 'Purchase Procurement';
    } else if (isExpense) {
        badgeIcon = 'fas fa-file-invoice-dollar';
        badgeClass = 'badge-doc-expense';
        badgeText = 'Operating Expense';
    }

    const items = res.items || [];
    const itemsHtml = items.map(i => `
        <tr class="doc-lookup-row">
            <td class="doc-cell-name">${escapeHtml(i.name || '')}</td>
            <td class="doc-cell-batch">${escapeHtml(i.batch || 'N/A')}</td>
            <td class="doc-cell-qty">${i.qty}</td>
            <td class="doc-cell-price">৳${formatMoney(i.price || i.cost || 0)}</td>
            <td class="doc-cell-total">৳${formatMoney(i.total || 0)}</td>
        </tr>
    `).join('');

    const subtotal = res.subtotal !== undefined ? res.subtotal : res.grandTotal;
    const discount = parseFloat(res.discount) || 0;
    const grandTotal = parseFloat(res.grandTotal) || 0;
    const paidAmount = parseFloat(res.paidAmount) || 0;
    const dueAmount = res.dueAmount !== undefined ? parseFloat(res.dueAmount) : (grandTotal - paidAmount);

    return `
    <div class="doc-lookup-result-card">
        <!-- Top Title & Date/Mode Row -->
        <div class="doc-lookup-card-header">
            <div>
                <span class="doc-type-badge ${badgeClass}">
                    <i class="${badgeIcon}"></i> ${escapeHtml(badgeText)}
                </span>
                <div class="doc-lookup-main-id">
                    ${escapeHtml(res.id || '')}
                </div>
                ${res.memoNo ? `<div class="doc-lookup-memo-no">Memo No: ${escapeHtml(String(res.memoNo))}</div>` : ''}
            </div>
            <div style="text-align: right;">
                <div class="doc-lookup-date-label">DATE</div>
                <div class="doc-lookup-date-val">
                    ${formatDocDate(res.date)}
                </div>
                ${res.paymentType ? `
                    <span class="doc-lookup-payment-badge">
                        ${escapeHtml(res.paymentType)}
                    </span>
                ` : ''}
            </div>
        </div>

        <!-- 2-Column Info Grid -->
        <div class="doc-lookup-info-grid">
            <div>
                <div><strong>${isPurchase ? 'Supplier:' : (isExpense ? 'Category:' : 'Customer:')}</strong> <span>${escapeHtml(res.customerName || res.supplierName || res.category || 'N/A')}</span></div>
                <div style="margin-top: 4px;"><strong>${isExpense ? 'Note:' : 'Phone:'}</strong> <span>${escapeHtml(isExpense ? (res.note || 'N/A') : (res.customerPhone || res.supplierPhone || 'N/A'))}</span></div>
            </div>
            <div>
                <div><strong>Warehouse:</strong> <span>${escapeHtml(res.warehouse || 'Begumganj 2')}</span></div>
                <div style="margin-top: 4px;"><strong>Billed By:</strong> <span>${escapeHtml(res.createdBy || 'U0001')}</span></div>
            </div>
        </div>

        ${items.length > 0 ? `
        <!-- Items Table -->
        <div class="table-responsive doc-lookup-table-wrap">
            <table class="doc-lookup-table">
                <thead>
                    <tr>
                        <th style="width: 34%;">Item / Product</th>
                        <th style="width: 26%;">Batch</th>
                        <th style="width: 12%; text-align: center;">Qty</th>
                        <th style="width: 14%; text-align: right;">Price</th>
                        <th style="width: 14%; text-align: right;">Total</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsHtml}
                </tbody>
            </table>
        </div>
        ` : ''}

        <!-- Totals Summary Box -->
        <div class="doc-lookup-totals-box">
            <div class="doc-lookup-totals-row">
                <span class="doc-totals-label">Subtotal:</span>
                <span class="doc-totals-val">৳ ${formatMoney(subtotal)}</span>
            </div>
            ${discount > 0 ? `
            <div class="doc-lookup-totals-row doc-totals-discount">
                <span>Discount:</span>
                <span>- ৳ ${formatMoney(discount)}</span>
            </div>
            ` : ''}
            <div class="doc-totals-divider"></div>
            <div class="doc-lookup-grand-row">
                <span>Grand Total:</span>
                <span>৳ ${formatMoney(grandTotal)}</span>
            </div>
            <div class="doc-lookup-sub-row">
                <span class="doc-paid-val">Paid: ৳ ${formatMoney(paidAmount)}</span>
                <span class="doc-due-val ${dueAmount > 0 ? 'is-due' : 'is-clear'}">Due: ৳ ${formatMoney(dueAmount)}</span>
            </div>
        </div>
    </div>
    `;
};

// SETTINGS & MASTER DATA
window.refreshMasterLists = function() {
    google.script.run.withSuccessHandler(data => renderMasterList('categoryListContainer', data, 'Category_Name', 'Category_ID', 'Categories')).getData('Categories');
    google.script.run.withSuccessHandler(data => renderMasterList('brandListContainer', data, 'Brand_Name', 'Brand_ID', 'Brands')).getData('Brands');
    google.script.run.withSuccessHandler(data => renderMasterList('warehouseListContainer', data, 'Warehouse_Name', 'Warehouse_ID', 'Warehouses')).getData('Warehouses');
    google.script.run.withSuccessHandler(data => renderMasterList('bankListContainer', data, 'Bank_Name', 'Bank_ID', 'Settings_Banks')).getData('Settings_Banks');
    google.script.run.withSuccessHandler(data => renderMasterList('expenseCategoryListContainer', data, 'Category_Name', 'EC_ID', 'Settings_Expense_Categories')).getData('Settings_Expense_Categories');
    google.script.run.withSuccessHandler(data => renderMasterList('customerTypeListContainer', data, 'Type_Name', 'CT_ID', 'Settings_Customer_Types')).getData('Settings_Customer_Types');
};

function renderMasterList(containerId, data, nameKey, idKey, sheetName) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const lowerName = nameKey.toLowerCase();
    const lowerId = idKey.toLowerCase();
    const isViewer = window.isViewerRole();

    box.innerHTML = (data || []).map(item => {
        const valName = item[nameKey] !== undefined ? item[nameKey] : (item[lowerName] !== undefined ? item[lowerName] : '');
        const valId = item[idKey] !== undefined ? item[idKey] : (item[lowerId] !== undefined ? item[lowerId] : '');
        const status = item.Status || item.status || 'Active';
        const isActive = status === 'Active';
        const safeName = escapeHtml(String(valName));
        const safeId = escapeHtml(String(valId));
        const safeStatus = escapeHtml(String(status));
        const encName = encodeURIComponent(String(valName));
        const encId = encodeURIComponent(String(valId));
        const encStatus = encodeURIComponent(String(status));

        return `
        <div class="master-item-row ${isActive ? 'active' : 'inactive'}">
            <div class="master-item-info">
                <span class="master-item-id-badge">${safeId}</span>
                <span class="master-item-name ${isActive ? '' : 'inactive'}" title="${safeName}">${safeName}</span>
            </div>
            <div class="master-item-actions">
                <button type="button" class="master-btn-status ${isActive ? 'is-active' : 'is-inactive'}" 
                    ${isViewer ? 'disabled style="cursor:not-allowed;opacity:0.35;" title="Permission Denied: Viewers cannot modify master data"' : `onclick="toggleMasterStatus('${sheetName}', decodeURIComponent('${encId}'))" title="${safeStatus} - Click to toggle"`}>
                    <i class="fas ${isActive ? 'fa-check-circle' : 'fa-ban'}" style="font-size:11px;"></i>
                </button>
                <button type="button" class="master-btn-edit" 
                    ${isViewer ? 'disabled style="cursor:not-allowed;opacity:0.35;" title="Permission Denied: Viewers cannot modify master data"' : `onclick="openEditMasterModal('${sheetName}', decodeURIComponent('${encId}'), decodeURIComponent('${encName}'), decodeURIComponent('${encStatus}'))" title="Edit ${safeName}"`}>
                    <i class="fas fa-edit" style="font-size:11px;"></i>
                </button>
            </div>
        </div>`;
    }).join('') || '<p class="master-empty-text">No items recorded yet</p>';
    if (window.applyRolePermissions) window.applyRolePermissions();
}

window.toggleMasterStatus = function(sheetName, itemId) {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot change master data status.");
    }
    if (!sheetName || !itemId) return;
    google.script.run
        .withSuccessHandler(res => {
            refreshMasterLists();
            if (window.loadGlobalMetadata) window.loadGlobalMetadata();
        })
        .withFailureHandler(err => {
            showAlertModal("Update Failed", (err && err.message) ? err.message : "Failed to toggle status.");
        })
        .toggleMasterStatus(sheetName, itemId);
};

window.openEditMasterModal = function(sheetName, itemId, currentName, currentStatus) {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot edit master data.");
    }
    const titles = {
        'Categories': 'Edit Category',
        'Brands': 'Edit Brand',
        'Warehouses': 'Edit Warehouse',
        'Settings_Banks': 'Edit Bank Account',
        'Settings_Expense_Categories': 'Edit Operating Expense Category',
        'Settings_Customer_Types': 'Edit Customer Type'
    };
    const labels = {
        'Categories': 'Category Name',
        'Brands': 'Brand Name',
        'Warehouses': 'Warehouse Name',
        'Settings_Banks': 'Bank Account Name',
        'Settings_Expense_Categories': 'Expense Category Name',
        'Settings_Customer_Types': 'Customer Type Name'
    };
    const idKeys = {
        'Categories': 'Category_ID',
        'Brands': 'Brand_ID',
        'Warehouses': 'Warehouse_ID',
        'Settings_Banks': 'Bank_ID',
        'Settings_Expense_Categories': 'EC_ID',
        'Settings_Customer_Types': 'CT_ID'
    };
    const nameKeys = {
        'Categories': 'Category_Name',
        'Brands': 'Brand_Name',
        'Warehouses': 'Warehouse_Name',
        'Settings_Banks': 'Bank_Name',
        'Settings_Expense_Categories': 'Category_Name',
        'Settings_Customer_Types': 'Type_Name'
    };

    const titleEl = document.getElementById('editMasterModalTitle');
    const nameLabelEl = document.getElementById('editMasterNameLabel');
    if (titleEl) titleEl.innerHTML = `<i class="fas fa-edit" style="color:#4361ee;"></i> ${titles[sheetName] || 'Edit Item'}`;
    if (nameLabelEl) nameLabelEl.innerText = labels[sheetName] || 'Name';

    const sheetInp = document.getElementById('editMasterSheet');
    const idInp = document.getElementById('editMasterId');
    const idDisplay = document.getElementById('editMasterIdDisplay');
    const idKeyInp = document.getElementById('editMasterIdKey');
    const nameKeyInp = document.getElementById('editMasterNameKey');
    const nameInp = document.getElementById('editMasterInput');
    const statusInp = document.getElementById('editMasterStatus');

    if (sheetInp) sheetInp.value = sheetName;
    if (idInp) idInp.value = itemId;
    if (idDisplay) idDisplay.value = itemId;
    if (idKeyInp) idKeyInp.value = idKeys[sheetName] || 'ID';
    if (nameKeyInp) nameKeyInp.value = nameKeys[sheetName] || 'Name';
    if (nameInp) nameInp.value = currentName || '';
    if (statusInp) statusInp.value = (currentStatus === 'Inactive') ? 'Inactive' : 'Active';

    const modal = document.getElementById('editMasterModal');
    if (modal) {
        modal.style.display = 'flex';
        setTimeout(() => {
            if (nameInp) {
                nameInp.focus();
                nameInp.select();
            }
        }, 50);
    }
};

window.saveMasterItemEdit = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot modify master data.");
    }
    const sheetName = document.getElementById('editMasterSheet')?.value;
    const itemId = document.getElementById('editMasterId')?.value;
    const idKey = document.getElementById('editMasterIdKey')?.value;
    const nameKey = document.getElementById('editMasterNameKey')?.value;
    const inp = document.getElementById('editMasterInput');
    const newName = inp?.value?.trim();
    const newStatus = document.getElementById('editMasterStatus')?.value || 'Active';

    if (!sheetName || !itemId) return;
    if (!newName) {
        showAlertModal("Validation Error", "Name cannot be empty.");
        return;
    }

    const btn = document.getElementById('btnSaveMasterEdit');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
    }

    google.script.run
        .withSuccessHandler(res => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            closeModal('editMasterModal');
            refreshMasterLists();
            if (window.loadGlobalMetadata) window.loadGlobalMetadata();

            // Synchronize in-memory maps for real-time consistency
            if (sheetName === 'Categories' && typeof categoryMap !== 'undefined') {
                categoryMap[itemId] = newName;
                if (typeof renderProductTable === 'function' && typeof filteredProducts !== 'undefined' && filteredProducts.length > 0) {
                    renderProductTable();
                }
            } else if (sheetName === 'Brands' && typeof brandMap !== 'undefined') {
                brandMap[itemId] = newName;
                if (typeof renderProductTable === 'function' && typeof filteredProducts !== 'undefined' && filteredProducts.length > 0) {
                    renderProductTable();
                }
            } else if (sheetName === 'Warehouses' && typeof warehouseList !== 'undefined') {
                const wh = warehouseList.find(w => (w.Warehouse_ID || w.warehouse_id) === itemId);
                if (wh) {
                    wh.Warehouse_Name = newName;
                    wh.warehouse_name = newName;
                    wh.Status = newStatus;
                    wh.status = newStatus;
                }
            }

            showAlertModal("Updated", `${sheetName.replace('Settings_', '').replace('_', ' ')} item updated successfully.`);
            if (sheetName === 'Settings_Expense_Categories' && window.loadDepositsView) {
                if (typeof updateDepositDestinations === 'function') updateDepositDestinations();
            }
            if (sheetName === 'Settings_Customer_Types') {
                if (typeof syncCustomerTypeDropdowns === 'function') syncCustomerTypeDropdowns();
                if (typeof loadCustomerData === 'function') loadCustomerData();
            }
        })
        .withFailureHandler(err => {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            showAlertModal("Update Failed", (err && err.message) ? err.message : "Failed to update item.");
        })
        .updateMasterData(sheetName, itemId, newName, newStatus);
};

window.addMasterItem = function(sheetName, inputId) {
    if (window.isViewerRole()) {
        const typeNames = {
            'Categories': 'category',
            'Brands': 'brand',
            'Warehouses': 'warehouse',
            'Settings_Banks': 'bank account',
            'Settings_Expense_Categories': 'operating expense category',
            'Settings_Customer_Types': 'customer type'
        };
        return showAlertModal("Permission Denied", `Your account role is Viewer. Viewers cannot create new ${typeNames[sheetName] || 'master item'}.`);
    }
    const inp = document.getElementById(inputId);
    const val = inp?.value?.trim();
    if (!val) return;
    const nameField = sheetName === 'Categories' ? 'Category_Name' : 
                      sheetName === 'Brands' ? 'Brand_Name' : 
                      sheetName === 'Settings_Banks' ? 'Bank_Name' : 
                      sheetName === 'Settings_Expense_Categories' ? 'Category_Name' :
                      sheetName === 'Settings_Customer_Types' ? 'Type_Name' : 'Warehouse_Name';
    google.script.run
        .withSuccessHandler(() => {
            if (inp) inp.value = '';
            refreshMasterLists();
            if (window.loadGlobalMetadata) window.loadGlobalMetadata();
            if (sheetName === 'Settings_Expense_Categories' && window.loadDepositsView) {
                if (typeof updateDepositDestinations === 'function') updateDepositDestinations();
            }
            if (sheetName === 'Settings_Customer_Types') {
                if (typeof syncCustomerTypeDropdowns === 'function') syncCustomerTypeDropdowns();
            }
        })
        .withFailureHandler(err => {
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to add item.");
        })
        .writeData(sheetName, { [nameField]: val });
};

window.saveSystemConfig = function() {
    if (window.isViewerRole()) {
        return showAlertModal("Permission Denied", "Your account role is Viewer. Viewers cannot modify system settings.");
    }
    const form = document.getElementById('systemSettingsForm');
    if (!form) return;
    const data = new FormData(form);
    const obj = {};
    data.forEach((v, k) => obj[k] = v);

    if (obj.COMPANY_NAME) {
        window.applyCompanyNameUI(obj.COMPANY_NAME);
    }

    google.script.run
        .withSuccessHandler(() => {
            showAlertModal("Success", "Settings saved successfully.");
            window.loadSystemConfig();
        })
        .withFailureHandler(err => {
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to save settings.");
        })
        .saveSettings(obj);
};

// USERS
window.loadUsersData = function() {
    google.script.run.withSuccessHandler(users => {
        document.getElementById('userTableBody').innerHTML = (users || []).map(u => `
            <tr>
                <td><strong>${u.User_ID}</strong></td>
                <td>${u.Name}</td>
                <td>${u.Email}</td>
                <td>••••••</td>
                <td><span class="badge badge-info">${u.Role}</span></td>
                <td>
                    <select class="form-control" style="width:auto;" onchange="google.script.run.withSuccessHandler(loadUsersData).updateUserRole('${u.User_ID}', this.value)">
                        <option value="Admin" ${u.Role==='Admin'?'selected':''}>Admin</option>
                        <option value="Manager" ${u.Role==='Manager'?'selected':''}>Manager</option>
                        <option value="Sales" ${u.Role==='Sales'?'selected':''}>Sales</option>
                        <option value="Viewer" ${u.Role==='Viewer'?'selected':''}>Viewer</option>
                    </select>
                </td>
                <td><span class="badge badge-success">${u.Status}</span></td>
                <td><button class="btn-icon btn-delete" onclick="google.script.run.withSuccessHandler(loadUsersData).deleteUser('${u.User_ID}')"><i class="fas fa-trash"></i></button></td>
            </tr>`).join('');
    }).getUsers();
};

window.openAddUserModal = function() {
    const form = document.getElementById('addUserForm');
    if (form) form.reset();
    const modal = document.getElementById('addUserModal');
    if (modal && modal.style) modal.style.display = 'flex';
};

window.submitNewUser = function() {
    const data = {
        name: document.getElementById('new_name').value.trim(),
        email: document.getElementById('new_email').value.trim(),
        password: document.getElementById('new_password').value.trim(),
        role: document.getElementById('new_role').value
    };
    google.script.run.withSuccessHandler(() => {
        closeModal('addUserModal');
        loadUsersData();
    }).createUser(data);
};

// WAREHOUSE INFO ANALYTICS
let whValueSharePieChartInstance = null;

function generateMiniDonutSvg(slices, size = 64, strokeWidth = 11) {
    if (!slices || slices.length === 0) return '';
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const center = size / 2;
    const total = slices.reduce((acc, s) => acc + (s.percentage || 0), 0) || 100;
    let accumulatedOffset = 0;
    
    const circles = slices.map(slice => {
        const percent = (slice.percentage || 0) / total;
        const strokeLength = percent * circumference;
        const dashArray = `${strokeLength.toFixed(2)} ${(circumference - strokeLength).toFixed(2)}`;
        const dashOffset = -accumulatedOffset;
        accumulatedOffset += strokeLength;
        return `<circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="${slice.color}" stroke-width="${strokeWidth}" stroke-dasharray="${dashArray}" stroke-dashoffset="${dashOffset.toFixed(2)}" transform="rotate(-90 ${center} ${center})" />`;
    }).join('');
    
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="display:block; overflow:visible;">${circles}</svg>`;
}

window.loadWarehouseInfoData = function() {
    google.script.run.withSuccessHandler(res => {
        if (!res.success) return;
        renderWarehouseInfoView(res.data);
    }).getWarehouseInfoAnalytics();
};

window.renderWarehouseInfoView = function(d) {
    if (!d) return;
    window._lastWarehouseInfoData = d;
    const warehouses = d.warehouses || [];
    const grandTotalVal = d.grandTotalValue !== undefined ? d.grandTotalValue : warehouses.reduce((sum, w) => sum + (w.totalValue || 0), 0);
    const grandTotalCtn = d.grandTotalCtn !== undefined ? d.grandTotalCtn : warehouses.reduce((sum, w) => sum + (w.totalCtn || 0), 0);
    const totalSkus = d.totalUniqueSkus !== undefined ? d.totalUniqueSkus : 0;
    const categoryBreakdown = d.categoryBreakdown !== undefined ? d.categoryBreakdown : [];

    function formatCompactTaka(val) {
        const num = parseFloat(val) || 0;
        if (num >= 10000000) {
            return (num / 10000000).toFixed(2) + ' Cr';
        }
        if (num >= 100000) {
            return (num / 100000).toFixed(2) + ' L';
        }
        return formatBD(num);
    }

    // 1. Total Stock Summary Card (Left Column)
    const summaryCardEl = document.getElementById('totalWarehouseSummaryCard');
    if (summaryCardEl) {
        summaryCardEl.innerHTML = `
            <div class="wh-summary-card">
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
                        <div>
                            <div style="font-size: 0.72rem; font-weight: 800; color: #3b82f6; text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 2px;">ALL WAREHOUSES</div>
                            <h3 class="wh-summary-title" style="font-size: 1.15rem; font-weight: 800; margin: 0;">Total Stock Summary</h3>
                        </div>
                        <div style="width: 34px; height: 34px; border-radius: 8px; background: #3b82f6; color: white; display: flex; align-items: center; justify-content: center; font-size: 0.95rem;">
                            <i class="fas fa-boxes"></i>
                        </div>
                    </div>

                    <div style="margin-bottom: 16px;">
                        <div class="wh-summary-amount" style="font-size: 1.95rem; font-weight: 900; line-height: 1.15; margin-bottom: 4px;">
                            ৳ ${formatBD(grandTotalVal)}
                        </div>
                        <div class="wh-summary-words" style="font-size: 0.82rem; font-weight: 700; line-height: 1.35; word-wrap: break-word; overflow-wrap: break-word; white-space: normal;">
                            Stk Amt: ${grandTotalVal > 0 ? numberToWordsCroreLakh(grandTotalVal) : 'Zero Taka'}
                        </div>
                    </div>

                    ${categoryBreakdown.length > 0 ? `
                    <div class="wh-summary-breakdown-row">
                        <div class="wh-summary-donut-wrap">
                            ${generateMiniDonutSvg(categoryBreakdown, 76, 14)}
                        </div>
                        <div class="wh-summary-breakdown-list">
                            ${categoryBreakdown.map(cat => `
                                <div class="wh-summary-cat-item">
                                    <div style="display: flex; align-items: center; gap: 6px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                                        <span style="width: 7px; height: 7px; border-radius: 50%; background: ${cat.color}; display: inline-block; flex-shrink: 0;"></span>
                                        <span class="wh-summary-cat-name" style="overflow: hidden; text-overflow: ellipsis;">${cat.name} (${cat.percentage}%)</span>
                                    </div>
                                    <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                                        <span class="wh-ctn-badge">${formatBD(cat.ctn !== undefined ? cat.ctn : (cat.totalCtn || 0))} CTN</span>
                                        <span class="wh-summary-cat-val" style="font-weight: 700; white-space: nowrap; text-align: right; min-width: 75px;">৳${formatBD(cat.value)}</span>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                    ` : `
                    <div style="padding: 18px 0; color: #94a3b8; font-size: 0.82rem; font-weight: 600; text-align: center; border-radius: 8px; background: rgba(148, 163, 184, 0.06); margin-bottom: 12px;">
                        <i class="fas fa-box-open" style="margin-right: 6px; font-size: 1rem;"></i> No stock stored in warehouses
                    </div>
                    `}
                </div>

                <div class="wh-summary-footer" style="border-top: 1px solid var(--border-color, #f1f5f9); padding-top: 12px; margin-top: auto; display: flex; justify-content: space-between; align-items: center; font-size: 0.85rem;">
                    <div>Total CTN: <strong style="font-weight: 800;">${formatBD(grandTotalCtn)}</strong></div>
                    <div>Total SKUs: <strong style="font-weight: 800;">${totalSkus}</strong></div>
                </div>
            </div>`;
    }

    // 2. Individual Warehouse Cards (2x2 Right Grid)
    const gridEl = document.getElementById('whMergedCardsGrid');
    if (gridEl) {
        gridEl.innerHTML = warehouses.map(w => {
            const categories = w.categories || [];
            return `
            <div class="wh-single-card">
                <div>
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                        <div class="wh-single-name" style="font-size: 0.95rem; font-weight: 800;">${w.name}</div>
                        <div style="width: 28px; height: 28px; border-radius: 6px; background: ${w.badgeColor}; color: white; display: flex; align-items: center; justify-content: center; font-size: 0.8rem;">
                            <i class="fas fa-warehouse"></i>
                        </div>
                    </div>

                    <div class="wh-single-card-body">
                        <div class="wh-single-card-val">
                            <div class="wh-single-amount" style="font-size: 1.25rem; font-weight: 900; line-height: 1.15; margin-bottom: 4px;">
                                ৳ ${formatBD(w.totalValue)}
                            </div>
                            <div class="wh-single-words" style="font-size: 0.72rem; font-weight: 700; line-height: 1.35; word-wrap: break-word; overflow-wrap: break-word; white-space: normal;">
                                Stk Amt: ${w.totalValue > 0 ? numberToWordsCroreLakh(w.totalValue) : 'Zero Taka'}
                            </div>
                        </div>

                        ${categories.length > 0 ? `
                        <div class="wh-single-card-catbox">
                            <div style="width: 40px; height: 40px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;">
                                ${generateMiniDonutSvg(categories, 40, 6)}
                            </div>
                            <div style="display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0;">
                                ${categories.map(c => `
                                    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.66rem; gap: 6px;">
                                        <div style="display: flex; align-items: center; gap: 3px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                                            <span style="width: 5px; height: 5px; border-radius: 50%; background: ${c.color}; display: inline-block; flex-shrink: 0;"></span>
                                            <span class="wh-cat-name-text" style="overflow: hidden; text-overflow: ellipsis;">${c.name} (${c.percentage}%)</span>
                                        </div>
                                        <div style="display: flex; align-items: center; gap: 5px; flex-shrink: 0;">
                                            <span class="wh-ctn-badge-sm">${formatBD(c.ctn !== undefined ? c.ctn : (c.totalCtn || 0))} CTN</span>
                                            <div class="wh-catbox-val" style="font-weight: 700; white-space: nowrap; text-align: right;" title="৳${formatBD(c.value)}">৳${formatCompactTaka(c.value)}</div>
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                        ` : `
                        <div style="padding: 10px 0; color: #94a3b8; font-size: 0.72rem; font-weight: 600; text-align: center;">
                            No stock in warehouse
                        </div>
                        `}
                    </div>
                </div>

                <div class="wh-single-footer" style="border-top: 1px solid var(--border-color, #f1f5f9); padding-top: 8px; margin-top: auto; display: flex; justify-content: space-between; align-items: center; font-size: 0.76rem;">
                    <div>CTN: <strong style="font-weight: 800;">${formatBD(w.totalCtn)}</strong></div>
                    <div>SKU: <strong style="font-weight: 800;">${w.skuCount || 0}</strong></div>
                </div>
            </div>`;
        }).join('');
    }

    // 3. Render Bottom Left Clustered Bar Chart: Stock Level by Category & Warehouse
    renderWhCategoryBarChart(d.categories || ['Sesa', 'Olive Oil', 'Vasmol'], warehouses);

    // 4. Render Bottom Right Pie Chart: Warehouse Value Share
    renderWhValueSharePieChart(warehouses);
};

// Helper for elegant light pastel palette across warehouse charts
function getWhLightPalette(w, idx) {
    const lightPalette = [
        { bg: '#93c5fd', border: '#60a5fa', hover: '#bfdbfe' }, // MouloviBazar (Soft Sky Blue)
        { bg: '#86efac', border: '#4ade80', hover: '#bbf7d0' }, // Begumganj 2 (Soft Mint Green)
        { bg: '#fdba74', border: '#fb923c', hover: '#fed7aa' }, // Begumganj 3 (Soft Peach/Orange)
        { bg: '#d8b4fe', border: '#c084fc', hover: '#e9d5ff' }, // Armanitola (Soft Lavender/Violet)
        { bg: '#fbcfe8', border: '#f472b6', hover: '#fce7f3' }, // Soft Rose/Pink
        { bg: '#a5f3fc', border: '#38bdf8', hover: '#cffafe' }  // Soft Cyan
    ];
    const id = (w.id || '').toUpperCase();
    if (id === 'W001' || (w.name && w.name.includes('Moulovi'))) return lightPalette[0];
    if (id === 'W002' || (w.name && w.name.includes('Begumganj 2'))) return lightPalette[1];
    if (id === 'W003' || (w.name && w.name.includes('Begumganj 3'))) return lightPalette[2];
    if (id === 'W004' || (w.name && w.name.includes('Armanitola'))) return lightPalette[3];
    return lightPalette[idx % lightPalette.length];
}

function renderWhCategoryBarChart(categories, warehouses) {
    const canvas = document.getElementById('whCategoryBarChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (whCategoryBarChartInstance) {
        whCategoryBarChartInstance.destroy();
    }

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark' || document.body.classList.contains('dark-mode');

    const datasets = warehouses.map((w, idx) => {
        const palette = getWhLightPalette(w, idx);
        return {
            label: w.name,
            data: categories.map(cat => {
                if (w.stockValueByCategory && w.stockValueByCategory[cat] !== undefined) {
                    return w.stockValueByCategory[cat];
                }
                const found = (w.categories || []).find(c => c.name.toLowerCase() === cat.toLowerCase());
                return found ? (found.value || 0) : 0;
            }),
            backgroundColor: palette.bg,
            borderWidth: 0,
            borderColor: 'transparent',
            hoverBackgroundColor: palette.hover,
            borderRadius: 4,
            barPercentage: 0.85,
            categoryPercentage: 0.75
        };
    });

    const isSmallScreen = typeof window !== 'undefined' && window.innerWidth < 500;

    whCategoryBarChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: categories,
            datasets: datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'top',
                    align: 'center',
                    labels: {
                        boxWidth: 12,
                        boxHeight: 12,
                        usePointStyle: false,
                        font: { size: isSmallScreen ? 10 : 11.5, family: 'Inter, Segoe UI, sans-serif', weight: '700' },
                        padding: isSmallScreen ? 8 : 12,
                        color: isDark ? '#f8fafc' : '#1e293b'
                    }
                },
                tooltip: {
                    backgroundColor: isDark ? '#1e293b' : '#0f172a',
                    titleColor: '#f8fafc',
                    bodyColor: '#f8fafc',
                    borderColor: isDark ? '#334155' : 'transparent',
                    borderWidth: isDark ? 1 : 0,
                    callbacks: {
                        label: function(item) {
                            return ` ${item.dataset.label}: ৳ ${Number(item.parsed.y).toLocaleString('en-US')}`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: {
                        font: { size: isSmallScreen ? 9.5 : 11, weight: '600' },
                        color: isDark ? '#cbd5e1' : '#475569',
                        maxRotation: isSmallScreen ? 30 : 0
                    }
                },
                y: {
                    beginAtZero: true,
                    ticks: {
                        callback: function(val) {
                            if (val >= 10000000) return '৳ ' + (val / 10000000).toFixed(val % 10000000 === 0 ? 0 : 1) + ' Cr';
                            if (val >= 100000) return '৳ ' + (val / 100000).toFixed(val % 100000 === 0 ? 0 : 1) + ' L';
                            if (val >= 1000) return '৳ ' + (val / 1000).toFixed(0) + 'k';
                            return '৳ ' + val;
                        },
                        font: { size: isSmallScreen ? 9 : 10, weight: '600' },
                        color: isDark ? '#94a3b8' : '#64748b'
                    },
                    grid: { color: isDark ? 'rgba(51, 65, 85, 0.4)' : '#f1f5f9' }
                }
            }
        }
    });
}

function renderWhValueSharePieChart(warehouses) {
    const canvas = document.getElementById('whValueSharePieChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (whValueSharePieChartInstance) {
        whValueSharePieChartInstance.destroy();
    }

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark' || document.body.classList.contains('dark-mode');

    const labels = warehouses.map(w => w.name);
    const dataVals = warehouses.map(w => w.totalValue || 0);
    const bgColors = warehouses.map((w, idx) => getWhLightPalette(w, idx).bg);
    const borderColors = warehouses.map((w, idx) => getWhLightPalette(w, idx).border);

    // Custom Callout Plugin: identical to screenshot on desktop, intelligently clamped on mobile
    const calloutPlugin = {
        id: 'whValueCallouts',
        afterDraw(chart) {
            const chartCtx = chart.ctx;
            const meta = chart.getDatasetMeta(0);
            if (!meta || !meta.data) return;

            const total = dataVals.reduce((a, b) => a + b, 0);
            if (!meta || !meta.data || total <= 0) return;
            const chartWidth = chart.width;
            const isNarrow = chartWidth < 480;
            const isVeryNarrow = chartWidth < 360;

            meta.data.forEach((arc, i) => {
                const w = warehouses[i];
                if (!w) return;
                const angle = (arc.startAngle + arc.endAngle) / 2;
                const percent = Math.round((w.totalValue / total) * 100);

                // 1. Draw percentage inside the slice with dark text for high contrast on light pastel colors
                const midRadius = (arc.innerRadius + arc.outerRadius) * 0.55;
                const insideX = arc.x + Math.cos(angle) * midRadius;
                const insideY = arc.y + Math.sin(angle) * midRadius;

                chartCtx.save();
                chartCtx.fillStyle = '#0f172a';
                chartCtx.font = isNarrow ? 'bold 10px Inter, Segoe UI, sans-serif' : 'bold 11px Inter, Segoe UI, sans-serif';
                chartCtx.textAlign = 'center';
                chartCtx.textBaseline = 'middle';
                if (percent >= (isNarrow ? 8 : 5)) {
                    chartCtx.fillText(`${percent}%`, insideX, insideY);
                }

                // 2. Draw Callout pointer line and label outside
                const outerX = arc.x + Math.cos(angle) * arc.outerRadius;
                const outerY = arc.y + Math.sin(angle) * arc.outerRadius;
                const elbowDist = arc.outerRadius + (isNarrow ? 12 : 18);
                const elbowX = arc.x + Math.cos(angle) * elbowDist;
                const elbowY = arc.y + Math.sin(angle) * elbowDist;

                const isRight = Math.cos(angle) >= 0;
                const lineDist = isNarrow ? (isVeryNarrow ? 12 : 18) : 26;
                const lineEndDist = isRight ? lineDist : -lineDist;
                let endX = elbowX + lineEndDist;
                const endY = elbowY;

                // Measure text
                const nameFont = isNarrow ? 'bold 10px Inter, Segoe UI, sans-serif' : 'bold 11.5px Inter, Segoe UI, sans-serif';
                const valFont = isNarrow ? 'bold 9.5px Inter, Segoe UI, sans-serif' : 'bold 10.5px Inter, Segoe UI, sans-serif';
                const ctnFont = isNarrow ? '600 8.5px Inter, Segoe UI, sans-serif' : '600 9.5px Inter, Segoe UI, sans-serif';

                chartCtx.font = nameFont;
                const nameWidth = chartCtx.measureText(w.name).width;
                chartCtx.font = valFont;
                const valWidth = chartCtx.measureText(`৳${formatBD(w.totalValue)}`).width;
                const maxLabelWidth = Math.max(nameWidth, valWidth);

                // Smart clamping so no labels bleed off canvas on mobile
                if (isRight) {
                    if (endX + 6 + maxLabelWidth > chartWidth - 4) {
                        endX = Math.max(elbowX + 2, chartWidth - 4 - maxLabelWidth - 6);
                    }
                } else {
                    if (endX - 6 - maxLabelWidth < 4) {
                        endX = Math.min(elbowX - 2, 4 + maxLabelWidth + 6);
                    }
                }

                // Draw line with matching soft border color
                chartCtx.beginPath();
                chartCtx.moveTo(outerX, outerY);
                chartCtx.lineTo(elbowX, elbowY);
                chartCtx.lineTo(endX, endY);
                chartCtx.strokeStyle = borderColors[i] || bgColors[i] || (isDark ? '#64748b' : '#94a3b8');
                chartCtx.lineWidth = isNarrow ? 1.5 : 2;
                chartCtx.stroke();

                // Draw text labels
                chartCtx.textAlign = isRight ? 'left' : 'right';
                const textX = endX + (isRight ? (isNarrow ? 4 : 6) : (isNarrow ? -4 : -6));

                // Warehouse Name: Clear, bright, high-contrast text in dark mode!
                chartCtx.font = nameFont;
                chartCtx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
                chartCtx.fillText(w.name, textX, endY - (isNarrow ? 12 : 14));

                // Value in deep blue / bright sky blue in dark mode
                chartCtx.font = valFont;
                chartCtx.fillStyle = isDark ? '#38bdf8' : '#2563eb';
                chartCtx.fillText(`৳${formatBD(w.totalValue)}`, textX, endY);

                // CTN Count
                chartCtx.font = ctnFont;
                chartCtx.fillStyle = isDark ? '#94a3b8' : '#64748b';
                chartCtx.fillText(`CTN: ${formatBD(w.totalCtn)}`, textX, endY + (isNarrow ? 10 : 12));

                chartCtx.restore();
            });
        }
    };

    whValueSharePieChartInstance = new Chart(ctx, {
        type: 'pie',
        data: {
            labels: labels,
            datasets: [{
                data: dataVals,
                backgroundColor: bgColors,
                borderWidth: 2.5,
                borderColor: isDark ? '#151e32' : '#ffffff',
                hoverOffset: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            layout: {
                padding: function(context) {
                    const w = (context && context.chart && context.chart.width) || window.innerWidth;
                    const isNarrow = w < 480;
                    return {
                        top: isNarrow ? 18 : 25,
                        bottom: isNarrow ? 18 : 25,
                        left: isNarrow ? 32 : 70,
                        right: isNarrow ? 32 : 70
                    };
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: isDark ? '#1e293b' : '#0f172a',
                    titleColor: '#f8fafc',
                    bodyColor: '#f8fafc',
                    borderColor: isDark ? '#334155' : 'transparent',
                    borderWidth: isDark ? 1 : 0,
                    callbacks: {
                        label: function(item) {
                            const val = item.raw || 0;
                            return ` ${item.label}: ৳ ${formatBD(val)}`;
                        }
                    }
                }
            }
        },
        plugins: [calloutPlugin]
    });
}

// MULTI-PRODUCT PURCHASE INBOUND (PAGE MODAL)
let mpp_cart = [];
let mpp_selected_product = null;
let mpp_master_products = [];
let isMppProcessing = false;

window.openMultiPurchaseModal = function() {
    const modal = document.getElementById('multiPurchaseModal');
    if (!modal) return;
    modal.style.display = 'flex';

    mpp_cart = [];
    mpp_selected_product = null;
    isMppProcessing = false;

    // Reset entry fields
    const searchInp = document.getElementById('mpp_prod_search');
    if (searchInp) searchInp.value = '';
    const batchInp = document.getElementById('mpp_batch');
    if (batchInp) batchInp.value = '';
    const expInp = document.getElementById('mpp_expiry');
    if (expInp) {
        const d = new Date();
        d.setFullYear(d.getFullYear() + 2);
        expInp.value = d.toISOString().split('T')[0];
    }
    const ctnQty = document.getElementById('mpp_ctn_qty');
    if (ctnQty) ctnQty.value = '0';
    const loosePcs = document.getElementById('mpp_loose_pcs');
    if (loosePcs) loosePcs.value = '0';
    const paidPcs = document.getElementById('mpp_paid_pcs');
    if (paidPcs) paidPcs.value = '0';
    const freePcs = document.getElementById('mpp_free_pcs');
    if (freePcs) freePcs.value = '0';
    const ctnCost = document.getElementById('mpp_ctn_cost');
    if (ctnCost) ctnCost.value = '';
    const unitCost = document.getElementById('mpp_unit_cost');
    if (unitCost) unitCost.value = '';
    const salePrice = document.getElementById('mpp_sale_price');
    if (salePrice) salePrice.value = '';
    const mrpPrice = document.getElementById('mpp_mrp_price');
    if (mrpPrice) mrpPrice.value = '';

    // Date
    const pDate = document.getElementById('mpp_purchase_date');
    if (pDate) {
        pDate.value = new Date().toISOString().split('T')[0];
    }

    // Populate Warehouses
    google.script.run.withSuccessHandler(data => {
        const whSel = document.getElementById('mpp_warehouse_select');
        if (whSel && data) {
            whSel.innerHTML = data.map(w => `<option value="${w.Warehouse_ID || w.warehouse_id}">${w.Warehouse_Name || w.warehouse_name}</option>`).join('');
            const mb = data.find(w => (w.Warehouse_Name || w.warehouse_name || '').toLowerCase().includes('moulovi'));
            if (mb) whSel.value = mb.Warehouse_ID || mb.warehouse_id;
        }
    }).getWarehouses();

    // Populate Suppliers
    google.script.run.withSuccessHandler(data => {
        const suppSel = document.getElementById('mpp_supplier_select');
        if (suppSel && data) {
            suppSel.innerHTML = '<option value="">Select Supplier</option>' + (data || []).map(s => `<option value="${s.Supplier_ID || s.supplier_id}">${s.Supplier_Name || s.supplier_name}</option>`).join('');
        }
    }).getData('Suppliers');

    // Populate Products
    if (allProducts && allProducts.length) {
        mpp_master_products = allProducts;
    } else if (qp_master_products && qp_master_products.length) {
        mpp_master_products = qp_master_products;
    }
    google.script.run.withSuccessHandler(prods => {
        mpp_master_products = prods || [];
        if (prods && prods.length) allProducts = prods;
        (prods || []).forEach(p => {
            if (p.Product_ID) productMap[p.Product_ID] = p;
            if (p.product_id) productMap[p.product_id] = p;
        });
    }).getData('Products');

    mpp_renderTable();
};

window.mpp_searchProducts = function(val) {
    const dropdown = document.getElementById('mpp_prod_dropdown');
    if (!dropdown) return;
    const q = String(val || '').trim().toLowerCase();
    if (!q) {
        dropdown.style.display = 'none';
        return;
    }
    const matches = (mpp_master_products || []).filter(p => {
        const name = String(p.Product_Name || p.product_name || '').toLowerCase();
        const id = String(p.Product_ID || p.product_id || '').toLowerCase();
        const barcode = String(p.Barcode || p.barcode || '').toLowerCase();
        return name.includes(q) || id.includes(q) || barcode.includes(q);
    });

    if (!matches.length) {
        dropdown.innerHTML = '<div style="padding: 10px 14px; color: #94a3b8; font-size: 0.82rem;">No matching products found</div>';
        dropdown.style.display = 'block';
        return;
    }

    dropdown.innerHTML = matches.slice(0, 10).map(p => {
        const pId = p.Product_ID || p.product_id;
        const pName = p.Product_Name || p.product_name;
        const barcode = p.Barcode || p.barcode || '';
        const packSize = parseInt(p.Pack_Size || p.pack_size || p.upc || p.Carton_Size || 1) || 1;
        const cost = parseFloat(p.Cost_Price || p.cost_price || p.unit_price || 0) || 0;
        return `
            <div onclick="mpp_selectProduct('${pId}')" class="mpp-dropdown-item">
                <div>
                    <strong class="mpp-dd-name">${escapeHtml(pName)}</strong>
                    <div class="mpp-dd-info" style="font-size: 0.74rem; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 2px;">
                        <span>Code: <strong>${pId}</strong></span>
                        <span>|</span>
                        <span>Pack: <strong>${packSize} pcs</strong></span>
                        ${barcode ? `<span style="font-family: monospace; color: #4361ee; background: #eef2ff; padding: 0 5px; border-radius: 3px; font-weight: 700;"><i class="fas fa-barcode"></i> ${escapeHtml(barcode)}</span>` : ''}
                    </div>
                </div>
                <div class="mpp-dd-cost" style="text-align: right; color: #10b981; font-weight: 700; font-size: 0.82rem;">
                    ৳ ${cost.toFixed(2)}
                </div>
            </div>
        `;
    }).join('');
    dropdown.style.display = 'block';
};

window.mpp_scanBarcode = function(code) {
    const val = (code !== undefined && code !== null) ? String(code).trim() : (document.getElementById('mpp_barcode_input')?.value.trim() || '');
    if (!val) {
        if (typeof window.openMppBarcodeScanner === 'function') {
            window.openMppBarcodeScanner();
        } else {
            const inp = document.getElementById('mpp_barcode_input');
            if (inp) inp.focus();
        }
        return;
    }
    const clean = val.toLowerCase();
    const stripped = clean.replace(/^0+/, '');
    const prods = (mpp_master_products && mpp_master_products.length) ? mpp_master_products : (allProducts && allProducts.length ? allProducts : (qp_master_products && qp_master_products.length ? qp_master_products : Object.values(productMap || {})));
    const match = prods.find(p => {
        if (!p) return false;
        const b = String(p.Barcode || p.barcode || '').trim().toLowerCase();
        const id = String(p.Product_ID || p.product_id || p.id || '').trim().toLowerCase();
        if ((b && b === clean) || (id && id === clean)) return true;
        if (b && stripped && b.replace(/^0+/, '') === stripped) return true;
        return false;
    });

    const statusEl = document.getElementById('mpp_barcode_status');
    if (match) {
        const prodId = match.Product_ID || match.product_id || match.id;
        mpp_selectProduct(prodId);
        const bInp = document.getElementById('mpp_barcode_input');
        if (bInp) bInp.value = match.Barcode || match.barcode || val;
        if (statusEl) {
            statusEl.textContent = '✓ Found';
            statusEl.style.color = '#10b981';
            setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3000);
        }
    } else {
        if (statusEl) {
            statusEl.textContent = '✗ Not Found';
            statusEl.style.color = '#ef4444';
            setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3000);
        }
        showAlertModal("Barcode Not Found", `No product matches barcode or code: <strong>${escapeHtml(val)}</strong>.<br><small style="color:#64748b;">Please select from the search dropdown or verify product barcode in catalog.</small>`);
    }
};

window.mpp_selectProduct = function(pId) {
    const prods = (mpp_master_products && mpp_master_products.length) ? mpp_master_products : (allProducts && allProducts.length ? allProducts : (qp_master_products && qp_master_products.length ? qp_master_products : Object.values(productMap || {})));
    const p = prods.find(item => (item.Product_ID || item.product_id || item.id) === pId) || productMap[pId];
    if (!p) return;
    mpp_selected_product = p;

    const searchInp = document.getElementById('mpp_prod_search');
    if (searchInp) searchInp.value = p.Product_Name || p.product_name || p.name;

    const bInp = document.getElementById('mpp_barcode_input');
    if (bInp) bInp.value = p.Barcode || p.barcode || '';

    const statusEl = document.getElementById('mpp_barcode_status');
    if (statusEl) {
        statusEl.textContent = (p.Barcode || p.barcode) ? '✓ Barcode' : '';
        statusEl.style.color = '#10b981';
    }

    const dropdown = document.getElementById('mpp_prod_dropdown');
    if (dropdown) dropdown.style.display = 'none';

    const packSize = parseInt(p.Pack_Size || p.pack_size || p.upc || p.UPC || p.Carton_Size || 1) || 1;
    const unitCostVal = parseFloat(p.Cost_Price || p.cost_price || p.Unit_Price || p.unit_price || 0) || 0;
    const ctnCostVal = unitCostVal * packSize;
    const salePriceVal = parseFloat(p.Sale_Price || p.sale_price || p.price || 0) || 0;
    const mrpPriceVal = parseFloat(p.MRP_Price || p.mrp_price || p.mrp || 0) || 0;

    const unitCost = document.getElementById('mpp_unit_cost');
    if (unitCost) unitCost.value = unitCostVal > 0 ? unitCostVal.toFixed(2) : '';

    const ctnCost = document.getElementById('mpp_ctn_cost');
    if (ctnCost) ctnCost.value = ctnCostVal > 0 ? ctnCostVal.toFixed(2) : '';

    const salePrice = document.getElementById('mpp_sale_price');
    if (salePrice) salePrice.value = salePriceVal > 0 ? salePriceVal.toFixed(2) : '';

    const mrpPrice = document.getElementById('mpp_mrp_price');
    if (mrpPrice) mrpPrice.value = mrpPriceVal > 0 ? mrpPriceVal.toFixed(2) : '';

    const batchInp = document.getElementById('mpp_batch');
    if (batchInp && !batchInp.value) {
        batchInp.value = 'BT-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.floor(100 + Math.random() * 900);
    }

    const ctnQty = document.getElementById('mpp_ctn_qty');
    if (ctnQty) {
        ctnQty.value = '0';
        ctnQty.focus();
    }
    const loosePcs = document.getElementById('mpp_loose_pcs');
    if (loosePcs) loosePcs.value = '0';
    const paidPcs = document.getElementById('mpp_paid_pcs');
    if (paidPcs) paidPcs.value = '0';
    const freePcs = document.getElementById('mpp_free_pcs');
    if (freePcs) freePcs.value = '0';
};

window.mpp_getPackSize = function() {
    if (!mpp_selected_product) return 1;
    const p = mpp_selected_product;
    return parseInt(p.Pack_Size || p.pack_size || p.upc || p.Carton_Size || 1) || 1;
};

window.mpp_calcFromCtn = function() {
    const packSize = mpp_getPackSize();
    const ctn = Math.max(0, parseInt(document.getElementById('mpp_ctn_qty')?.value) || 0);
    const loose = Math.max(0, parseInt(document.getElementById('mpp_loose_pcs')?.value) || 0);
    const paid = (ctn * packSize) + loose;
    const paidEl = document.getElementById('mpp_paid_pcs');
    if (paidEl) paidEl.value = paid;
};

window.mpp_calcFromLoose = function() {
    mpp_calcFromCtn();
};

window.mpp_calcFromPaid = function() {
    const packSize = mpp_getPackSize();
    const paid = Math.max(0, parseInt(document.getElementById('mpp_paid_pcs')?.value) || 0);
    const ctn = Math.floor(paid / packSize);
    const loose = paid % packSize;
    const ctnEl = document.getElementById('mpp_ctn_qty');
    if (ctnEl) ctnEl.value = ctn;
    const looseEl = document.getElementById('mpp_loose_pcs');
    if (looseEl) looseEl.value = loose;
};

window.mpp_calcFromCtnCost = function() {
    const packSize = mpp_getPackSize();
    const ctnCost = parseFloat(document.getElementById('mpp_ctn_cost')?.value) || 0;
    const unitEl = document.getElementById('mpp_unit_cost');
    if (unitEl && packSize > 0) {
        unitEl.value = (ctnCost / packSize).toFixed(2);
    }
};

window.mpp_calcFromUnitCost = function() {
    const packSize = mpp_getPackSize();
    const unitCost = parseFloat(document.getElementById('mpp_unit_cost')?.value) || 0;
    const ctnEl = document.getElementById('mpp_ctn_cost');
    if (ctnEl) {
        ctnEl.value = (unitCost * packSize).toFixed(2);
    }
};

window.mpp_addItem = function() {
    if (!mpp_selected_product) {
        return showAlertModal("Select Product", "Please search and select a product first.");
    }
    const p = mpp_selected_product;
    const pId = p.Product_ID || p.product_id;
    const pName = p.Product_Name || p.product_name;

    const ctn = Math.max(0, parseInt(document.getElementById('mpp_ctn_qty')?.value) || 0);
    const loose = Math.max(0, parseInt(document.getElementById('mpp_loose_pcs')?.value) || 0);
    const paid = Math.max(0, parseInt(document.getElementById('mpp_paid_pcs')?.value) || 0);
    const free = Math.max(0, parseInt(document.getElementById('mpp_free_pcs')?.value) || 0);

    const inboundStk = paid + free;
    if (inboundStk <= 0) {
        return showAlertModal("Validation", "Please enter quantity (Paid PCS or Free PCS) greater than 0.");
    }

    const unitCost = Math.max(0, parseFloat(document.getElementById('mpp_unit_cost')?.value) || 0);
    const salePrice = Math.max(0, parseFloat(document.getElementById('mpp_sale_price')?.value) || 0);
    const mrpPrice = Math.max(0, parseFloat(document.getElementById('mpp_mrp_price')?.value) || 0);
    const batch = document.getElementById('mpp_batch')?.value?.trim() || ('BT-' + Date.now().toString().slice(-6));
    const expiry = document.getElementById('mpp_expiry')?.value?.trim() || '2028-12-31';

    const lineTotal = Math.round(paid * unitCost);

    mpp_cart.push({
        id: pId,
        name: pName,
        barcode: p.Barcode || p.barcode || '',
        batch: batch,
        expiry: expiry,
        ctnQty: ctn,
        loosePcs: loose,
        paidQty: paid,
        freeQty: free,
        inboundStk: inboundStk,
        unitCost: unitCost,
        salePrice: salePrice,
        mrpPrice: mrpPrice,
        total: lineTotal
    });

    // Reset entry fields
    mpp_selected_product = null;
    const searchInp = document.getElementById('mpp_prod_search');
    if (searchInp) {
        searchInp.value = '';
        searchInp.focus();
    }
    const bInp = document.getElementById('mpp_barcode_input');
    if (bInp) bInp.value = '';
    const statusEl = document.getElementById('mpp_barcode_status');
    if (statusEl) statusEl.textContent = '';
    const batchInp = document.getElementById('mpp_batch');
    if (batchInp) batchInp.value = '';
    const ctnQty = document.getElementById('mpp_ctn_qty');
    if (ctnQty) ctnQty.value = '0';
    const loosePcs = document.getElementById('mpp_loose_pcs');
    if (loosePcs) loosePcs.value = '0';
    const paidPcs = document.getElementById('mpp_paid_pcs');
    if (paidPcs) paidPcs.value = '0';
    const freePcs = document.getElementById('mpp_free_pcs');
    if (freePcs) freePcs.value = '0';
    const ctnCost = document.getElementById('mpp_ctn_cost');
    if (ctnCost) ctnCost.value = '';
    const unitCostEl = document.getElementById('mpp_unit_cost');
    if (unitCostEl) unitCostEl.value = '';
    const salePriceEl = document.getElementById('mpp_sale_price');
    if (salePriceEl) salePriceEl.value = '';
    const mrpPriceEl = document.getElementById('mpp_mrp_price');
    if (mrpPriceEl) mrpPriceEl.value = '';

    mpp_renderTable();
};

window.mpp_removeItem = function(idx) {
    mpp_cart.splice(idx, 1);
    mpp_renderTable();
};

window.mpp_renderTable = function() {
    const tbody = document.getElementById('mpp_table_body');
    const emptyRow = document.getElementById('mpp_empty_row');
    const grandTotalEl = document.getElementById('mpp_grand_total');

    if (!tbody) return;

    if (!mpp_cart.length) {
        tbody.innerHTML = '';
        if (emptyRow) emptyRow.style.display = 'block';
        if (grandTotalEl) grandTotalEl.textContent = '৳ 0';
        return;
    }

    if (emptyRow) emptyRow.style.display = 'none';

    let grandTotal = 0;
    tbody.innerHTML = mpp_cart.map((item, idx) => {
        grandTotal += item.total;
        return `
            <tr class="mpp-table-row" style="font-size: 0.86rem;">
                <td class="mpp-cell-name" style="padding: 10px 14px; font-weight: 700; max-width: 200px; word-break: break-word;">
                    ${escapeHtml(item.name)}
                </td>
                <td style="padding: 10px 10px; font-family: monospace; font-size: 0.78rem;">
                    ${item.barcode ? `<span style="background: rgba(67,97,238,0.08); color: #4361ee; padding: 2px 6px; border-radius: 4px; border: 1px dashed rgba(67,97,238,0.3); font-weight: 700; white-space: nowrap;"><i class="fas fa-barcode"></i> ${escapeHtml(item.barcode)}</span>` : '<span style="color:#94a3b8; font-style:italic;">-</span>'}
                </td>
                <td class="mpp-cell-batch" style="padding: 10px 10px; font-size: 0.8rem; font-family: monospace;">
                    ${escapeHtml(item.batch)}
                </td>
                <td class="mpp-cell-expiry" style="padding: 10px 10px; font-size: 0.8rem;">
                    ${escapeHtml(item.expiry)}
                </td>
                <td class="mpp-cell-paid" style="padding: 10px 8px; text-align: center; font-weight: 700;">
                    ${item.paidQty}
                </td>
                <td style="padding: 10px 8px; text-align: center; font-weight: 800;">
                    ${item.freeQty > 0 ? `<span class="mpp-free-badge">${item.freeQty}</span>` : '0'}
                </td>
                <td style="padding: 10px 8px; text-align: center; font-weight: 800; color: #3b82f6;">
                    ${item.inboundStk}
                </td>
                <td class="mpp-cell-cost" style="padding: 10px 10px; text-align: right;">
                    ৳ ${item.unitCost.toFixed(2)}
                </td>
                <td class="mpp-cell-total" style="padding: 10px 14px; text-align: right; font-weight: 800;">
                    ৳ ${formatBD(item.total)}
                </td>
                <td style="padding: 10px 8px; text-align: center;">
                    <button type="button" onclick="mpp_removeItem(${idx})" style="background: none; border: none; color: #ef4444; cursor: pointer; padding: 4px; font-size: 0.9rem;" title="Remove Item">
                        <i class="fas fa-trash-alt"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    if (grandTotalEl) {
        grandTotalEl.textContent = `৳ ${formatBD(grandTotal)}`;
    }
};

window.mpp_submit = function() {
    if (isMppProcessing) return;

    if (!mpp_cart.length) {
        return showAlertModal("Validation", "Please add at least one product before saving the purchase.");
    }

    const whId = document.getElementById('mpp_warehouse_select')?.value;
    if (!whId) {
        return showAlertModal("Validation", "Please select a Destination Warehouse.");
    }

    const suppId = document.getElementById('mpp_supplier_select')?.value;
    if (!suppId) {
        return showAlertModal("Validation", "Please select a Supplier.");
    }

    const pDate = document.getElementById('mpp_purchase_date')?.value || new Date().toISOString().split('T')[0];
    const invoiceNo = 'PO-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.floor(100 + Math.random() * 900);

    const saveBtn = document.getElementById('mpp_btn_save');
    const origHtml = saveBtn ? saveBtn.innerHTML : '';

    isMppProcessing = true;
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
    }

    const payload = {
        warehouseId: whId,
        supplierId: suppId,
        date: pDate,
        invoiceNo: invoiceNo,
        items: mpp_cart.map(i => ({
            id: i.id,
            name: i.name,
            batch: i.batch,
            expiry: i.expiry,
            qty: i.paidQty,
            freeQty: i.freeQty,
            price: i.unitCost,
            salePrice: i.salePrice,
            mrpPrice: i.mrpPrice,
            total: i.total
        }))
    };

    google.script.run
        .withSuccessHandler(res => {
            isMppProcessing = false;
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = origHtml;
            }
            if (res && res.success) {
                closeModal('multiPurchaseModal');
                showAlertModal("Purchase Inbound Saved", `Successfully recorded ${mpp_cart.length} items with PO number: ${res.purchaseId || invoiceNo}`);
                loadPurchasesData();
                if (window.loadDashboardData) loadDashboardData();
                if (window.loadWarehouseInfoData) loadWarehouseInfoData();
                if (window.loadInventoryData) loadInventoryData();
            } else {
                showAlertModal("Error", (res && res.error) || "Failed to process purchase entry.");
            }
        })
        .withFailureHandler(err => {
            isMppProcessing = false;
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = origHtml;
            }
            showAlertModal("Error", (err && err.message) ? err.message : "Failed to record purchase.");
        })
        .createBulkPurchase(payload);
};

// Close dropdown on outside click
document.addEventListener('click', function(e) {
    const dropdown = document.getElementById('mpp_prod_dropdown');
    const searchInp = document.getElementById('mpp_prod_search');
    if (dropdown && searchInp && !dropdown.contains(e.target) && e.target !== searchInp) {
        dropdown.style.display = 'none';
    }
});
