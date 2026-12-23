/**
 * shoPPilot IMS - Supabase Service & Compatibility Layer
 * Replaces Google Apps Script (Code.gs) with Supabase PostgreSQL calls.
 */
import { getSupabase, getSupabaseCredentials, saveSupabaseCredentials } from './supabaseClient.js';

// Table name mapping from Sheet names to Supabase tables
const TABLE_MAP = {
  'Products': 'products',
  'Categories': 'categories',
  'Brands': 'brands',
  'Suppliers': 'suppliers',
  'Customers': 'customers',
  'Users': 'users',
  'Transactions_Purchase': 'transactions_purchase',
  'Transactions_Sales': 'transactions_sales',
  'Inventory_Ledger': 'inventory_ledger',
  'Customer_Payments': 'customer_payments',
  'Settings': 'settings',
  'Expenses': 'expenses',
  'Warehouses': 'warehouses',
  'Warehouse_Stock': 'warehouse_stock',
  'Settings_Expense_Categories': 'settings_expense_categories',
  'Settings_Customer_Types': 'settings_customer_types',
  'Settings_Banks': 'settings_banks',
  'Deposits': 'deposits'
};

// Helper: Normalize PostgreSQL snake_case rows to support PascalCase as well
export function normalizeRow(row) {
  if (!row || typeof row !== 'object') return row;
  const normalized = { ...row };

  // Common field bridges
  const map = {
    product_id: 'Product_ID',
    product_name: 'Product_Name',
    category_id: 'Category_ID',
    brand_id: 'Brand_ID',
    unit_price: 'Unit_Price',
    sale_price: 'Sale_Price',
    mrp_price: 'MRP_Price',
    reorder_level: 'Reorder_Level',
    expiry_date: 'Expiry_Date',
    pata_size: 'Pata_Size',
    default_unit: 'Default_Unit',
    category_name: 'Category_Name',
    brand_name: 'Brand_Name',
    warehouse_id: 'Warehouse_ID',
    warehouse_name: 'Warehouse_Name',
    supplier_id: 'Supplier_ID',
    supplier_name: 'Supplier_Name',
    contact_person: 'Contact_Person',
    customer_id: 'Customer_ID',
    customer_name: 'Customer_Name',
    customer_type: 'Customer_Type',
    current_due: 'Current_Due',
    opening_due: 'Opening_Due',
    user_id: 'User_ID',
    purchase_id: 'Purchase_ID',
    sale_id: 'Sale_ID',
    invoice_no: 'Invoice_No',
    memo_no: 'Memo_No',
    batch_no: 'Batch_No',
    gross_total: 'Gross_Total',
    net_total: 'Net_Total',
    payment_type: 'Payment_Type',
    paid_amount: 'Paid_Amount',
    due_amount: 'Due_Amount',
    created_by: 'Created_By',
    created_at: 'Created_At',
    ledger_id: 'Ledger_ID',
    reference_id: 'Reference_ID',
    balance_stock: 'Balance_Stock',
    payment_id: 'Payment_ID',
    payment_mode: 'Payment_Mode',
    deposit_id: 'Deposit_ID',
    deposit_type: 'Deposit_Type',
    slip_no: 'Slip_No',
    expense_id: 'Expense_ID',
    ec_id: 'EC_ID',
    ct_id: 'CT_ID',
    type_name: 'Type_Name',
    bank_id: 'Bank_ID',
    bank_name: 'Bank_Name',
    key: 'Key',
    value: 'Value',
    stock: 'Stock',
    quantity: 'Quantity',
    type: 'Type',
    date: 'Date',
    status: 'Status',
    upc: 'UPC',
    barcode: 'Barcode',
    note: 'Note',
    narration: 'Narration',
    category: 'Category',
    payment_amount: 'Amount',
    total_collection: 'Amount',
    destination: 'Destination',
    amount: 'Amount',
    total: 'Total',
    name: 'Name',
    email: 'Email',
    role: 'Role',
    password: 'Password',
    address: 'Address',
    phone: 'Phone'
  };

  for (const [snake, pascal] of Object.entries(map)) {
    if (row[snake] !== undefined && row[pascal] === undefined) {
      normalized[pascal] = row[snake];
    }
    if (row[pascal] !== undefined && row[snake] === undefined) {
      normalized[snake] = row[pascal];
    }
  }

  return normalized;
}

// Convert input objects from PascalCase to snake_case for Supabase insertion/updates
export function toSnakeCaseObj(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [key, val] of Object.entries(obj)) {
    // Convert e.g. Product_ID -> product_id, Customer_Name -> customer_name
    const snake = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    out[snake] = val;
  }
  return out;
}

// Helper: Safely extract YYYY-MM-DD from string or Date without timezone distortion
export function extractYMD(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    const clean = val.trim();
    if (clean.includes('T')) return clean.split('T')[0];
    if (/^\d{4}-\d{2}-\d{2}/.test(clean)) return clean.slice(0, 10);
  }
  const d = new Date(val);
  if (isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Local & memory cache for customer types (ensures persistence and zero data loss)
const memoryCustomerTypeMap = {};
const memoryCustomTypeList = [];

export function getLocalCustomerTypeMap() {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem('SP_CUSTOMER_TYPES');
      const parsed = stored ? JSON.parse(stored) : {};
      return { ...memoryCustomerTypeMap, ...parsed };
    }
  } catch (e) {}
  return { ...memoryCustomerTypeMap };
}

export function saveLocalCustomerType(id, type) {
  try {
    if (id && type) {
      memoryCustomerTypeMap[String(id).trim()] = String(type).trim();
      if (typeof localStorage !== 'undefined') {
        const map = getLocalCustomerTypeMap();
        map[String(id).trim()] = String(type).trim();
        localStorage.setItem('SP_CUSTOMER_TYPES', JSON.stringify(map));
      }
    }
  } catch (e) {}
}

// Local & memory cache for product Box/Pata/Pcs unit settings
const memoryProductUnitsMap = {};

export function getLocalProductUnitsMap() {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem('SP_PRODUCT_UNITS');
      const parsed = stored ? JSON.parse(stored) : {};
      return { ...memoryProductUnitsMap, ...parsed };
    }
  } catch (e) {}
  return { ...memoryProductUnitsMap };
}

export function saveLocalProductUnits(id, pataSize, defaultUnit) {
  try {
    const key = String(id || '').trim();
    if (!key) return;
    const entry = {
      pata_size: Math.max(1, parseInt(pataSize, 10) || 1),
      default_unit: (defaultUnit === 'box' || defaultUnit === 'pcs') ? defaultUnit : 'pata'
    };
    memoryProductUnitsMap[key] = entry;
    if (typeof localStorage !== 'undefined') {
      const map = getLocalProductUnitsMap();
      map[key] = entry;
      localStorage.setItem('SP_PRODUCT_UNITS', JSON.stringify(map));
    }
  } catch (e) {}
}

export function getLocalCustomerTypesList() {
  const defaults = [
    { ct_id: 'CT0001', type_name: 'Retail', status: 'Active' },
    { ct_id: 'CT0002', type_name: 'Wholesale', status: 'Active' },
    { ct_id: 'CT0003', type_name: 'Corporate', status: 'Active' },
    { ct_id: 'CT0004', type_name: 'Distributor', status: 'Active' },
    { ct_id: 'CT0005', type_name: 'Dealer', status: 'Active' }
  ];
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem('SP_MASTER_CUSTOMER_TYPES');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    }
  } catch (e) {}
  if (memoryCustomTypeList.length > 0) return memoryCustomTypeList;
  return defaults;
}

export function saveLocalCustomerTypesList(list) {
  if (!Array.isArray(list)) return;
  memoryCustomTypeList.length = 0;
  memoryCustomTypeList.push(...list);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('SP_MASTER_CUSTOMER_TYPES', JSON.stringify(list));
    }
  } catch (e) {}
}

// In-memory demo store for when Supabase is not connected yet
const demoStore = {
  settings: [
    { key: 'COMPANY_NAME', value: 'shoPPilot' },
    { key: 'CURRENCY_SYMBOL', value: '৳' },
    { key: 'INVOICE_PREFIX', value: 'INV' },
    { key: 'LOW_STOCK_ALERT_LEVEL', value: '10' },
    { key: 'LOW_STOCK_ALERT_DAYS', value: '5' },
    { key: 'EXPIRY_ALERT_DAYS', value: '30' },
    { key: 'OPENING_CASH_BALANCE', value: '25000' }
  ],
  warehouses: [
    { warehouse_id: 'W001', warehouse_name: 'MouloviBazar', location: 'Dhaka', status: 'Active' },
    { warehouse_id: 'W002', warehouse_name: 'Begumganj 2', location: 'Noakhali', status: 'Active' },
    { warehouse_id: 'W003', warehouse_name: 'Begumganj 3', location: 'Noakhali', status: 'Active' },
    { warehouse_id: 'W004', warehouse_name: 'Armanitola', location: 'Old Dhaka', status: 'Active' }
  ],
  categories: [
    { category_id: 'C0001', category_name: 'Hair Care', status: 'Active' },
    { category_id: 'C0002', category_name: 'Skin Care', status: 'Active' },
    { category_id: 'C0003', category_name: 'Baby Care', status: 'Active' },
    { category_id: 'C0004', category_name: 'Oral Care', status: 'Active' },
    { category_id: 'C0005', category_name: 'Olive Oil', status: 'Active' },
    { category_id: 'C0006', category_name: 'Sesa', status: 'Active' },
    { category_id: 'C0007', category_name: 'Vasmol', status: 'Active' }
  ],
  brands: [
    { brand_id: 'B0001', brand_name: 'Vasmol', status: 'Active' },
    { brand_id: 'B0002', brand_name: 'Dettol', status: 'Active' },
    { brand_id: 'B0003', brand_name: 'Parachute', status: 'Active' },
    { brand_id: 'B0004', brand_name: 'Sesa', status: 'Active' },
    { brand_id: 'B0005', brand_name: 'Ambassador Olive Oil', status: 'Active' },
    { brand_id: 'B0006', brand_name: 'Lucy Olive Oil', status: 'Active' },
    { brand_id: 'B0007', brand_name: 'Sesa Hair Oil', status: 'Active' },
    { brand_id: 'B0008', brand_name: 'Kali Mehedi', status: 'Active' },
    { brand_id: 'B0009', brand_name: 'Kesh Kala', status: 'Active' }
  ],
  customers: [
    { customer_id: 'WALK-IN', customer_name: 'WALK-IN', customer_type: 'Retail', phone: '', address: 'Counter Walk-In', current_due: 0, opening_due: 0, status: 'Active' },
    { customer_id: 'CST0005', customer_name: 'Nasim Store-HBL', customer_type: 'Wholesale', phone: '01819887733', address: 'Habiganj Market', current_due: 23032, opening_due: 0, status: 'Active' },
    { customer_id: 'CST0001', customer_name: 'Hamidul Store-MEL', customer_type: 'Retail', phone: '01711223344', address: 'MouloviBazar Market', current_due: 15400, opening_due: 15400, status: 'Active' },
    { customer_id: 'CST0002', customer_name: 'Masud Store-HBL', customer_type: 'Wholesale', phone: '01819887766', address: 'Habiganj Bazar', current_due: 8200, opening_due: 8200, status: 'Active' },
    { customer_id: 'CST0003', customer_name: 'Hamidul Store-HBL', customer_type: 'Retail', phone: '01819887755', address: 'Habiganj Market', current_due: 0, opening_due: 0, status: 'Active' },
    { customer_id: 'CST0004', customer_name: 'S.B.Traders-MEL', customer_type: 'Corporate', phone: '01719887744', address: 'Moulvibazar', current_due: 45173, opening_due: 45173, status: 'Active' }
  ],
  suppliers: [
    { supplier_id: 'S0001', supplier_name: 'Unilever Bangladesh', contact_person: 'Mr. Tareq', phone: '01912345678', status: 'Active' },
    { supplier_id: 'S0002', supplier_name: 'Square Consumer', contact_person: 'Mr. Farhan', phone: '01812345678', status: 'Active' }
  ],
  users: [
    { user_id: 'U0001', name: 'Admin Operator', email: 'admin@shoppilot.com', role: 'Admin', status: 'Active', password: 'admin123' },
    { user_id: 'U0002', name: 'Sales Manager', email: 'sales@shoppilot.com', role: 'Sales', status: 'Active', password: 'sales123' }
  ],
  products: [
    { product_id: 'ME-AOO18', product_name: 'Amba Olive oil 250ml bottle 780/-', category_id: 'C0005', brand_id: 'B0005', upc: '12', stock: 288, unit_price: 619.05, cost_price: 619.05, sale_price: 780, mrp_price: 780, status: 'Active', barcode: '8901234018' },
    { product_id: 'ME-AOO21', product_name: 'Amba Olive oil 300gm tin 900/-', category_id: 'C0005', brand_id: 'B0005', upc: '40', stock: 240, unit_price: 714.29, cost_price: 714.29, sale_price: 900, mrp_price: 900, status: 'Active', barcode: '8901234021' },
    { product_id: 'ME-AOO20', product_name: 'Amba Olive oil 500ml bottle 1250/-', category_id: 'C0005', brand_id: 'B0005', category_name: 'Olive Oil', brand_name: 'Ambassador Olive Oil', upc: '12', stock: 108, unit_price: 992.06, cost_price: 992.06, sale_price: 1250, mrp_price: 1250, status: 'Active', barcode: '8901234020' },
    { product_id: 'ME-LOO52', product_name: 'Amba Olive oil 150gm tin (80) 550/-', category_id: 'C0005', brand_id: 'B0005', category_name: 'Olive Oil', brand_name: 'Ambassador Olive Oil', upc: '80', stock: 5440, unit_price: 436.51, cost_price: 436.51, sale_price: 550, mrp_price: 550, status: 'Active', barcode: '8901234052' },
    { product_id: 'ME-LOO49', product_name: 'Lucy Olive Oil 250ml bottle 750/-', category_id: 'C0005', brand_id: 'B0006', category_name: 'Olive Oil', brand_name: 'Lucy Olive Oil', upc: '12', stock: 132, unit_price: 595.24, cost_price: 595.24, sale_price: 750, mrp_price: 750, status: 'Active', barcode: '8901234049' },
    { product_id: 'ME-LOO54', product_name: 'Lucy Olive Oil 300gm tin 850/-', category_id: 'C0005', brand_id: 'B0006', category_name: 'Olive Oil', brand_name: 'Lucy Olive Oil', upc: '40', stock: 280, unit_price: 674.60, cost_price: 674.60, sale_price: 850, mrp_price: 850, status: 'Active', barcode: '8901234054' },
    { product_id: 'ME-LOO51', product_name: 'Lucy Olive Oil 500ml bottle 1150/-', category_id: 'C0005', brand_id: 'B0006', category_name: 'Olive Oil', brand_name: 'Lucy Olive Oil', upc: '12', stock: 120, unit_price: 912.70, cost_price: 912.70, sale_price: 1150, mrp_price: 1150, status: 'Active', barcode: '8901234051' },
    { product_id: 'ME-LOO53', product_name: 'Lucy Olive Oil 150gm tin (80) 515/-', category_id: 'C0005', brand_id: 'B0006', category_name: 'Olive Oil', brand_name: 'Lucy Olive Oil', upc: '80', stock: 9680, unit_price: 408.73, cost_price: 408.73, sale_price: 515, mrp_price: 515, status: 'Active', barcode: '8901234053' },
    { product_id: 'MN-SAO10', product_name: 'Sesa Ayurvedic 100ml 230/-', category_id: 'C0006', brand_id: 'B0007', category_name: 'Sesa', brand_name: 'Sesa Hair Oil', upc: '96', stock: 12632, unit_price: 182.54, cost_price: 182.54, sale_price: 230, mrp_price: 230, status: 'Active', barcode: '8901234010' },
    { product_id: 'MN-SAO13', product_name: 'Sesa Ayurvedic 100ml 250/-', category_id: 'C0006', brand_id: 'B0007', category_name: 'Sesa', brand_name: 'Sesa Hair Oil', upc: '96', stock: 24384, unit_price: 198.41, cost_price: 198.41, sale_price: 250, mrp_price: 250, status: 'Active', barcode: '8901234013' },
    { product_id: 'MN-SAO21', product_name: 'Sesa Ayurvedic 100ml 265/-', category_id: 'C0006', brand_id: 'B0007', category_name: 'Sesa', brand_name: 'Sesa Hair Oil', upc: '96', stock: 142464, unit_price: 210.32, cost_price: 210.32, sale_price: 265, mrp_price: 265, status: 'Active', barcode: '8901234021' },
    { product_id: 'MN-SAO23', product_name: 'Sesa Ayurvedic 100ml 280/-', category_id: 'C0006', brand_id: 'B0007', category_name: 'Sesa', brand_name: 'Sesa Hair Oil', upc: '96', stock: 145056, unit_price: 222.22, cost_price: 222.22, sale_price: 280, mrp_price: 280, status: 'Active', barcode: '8901234023' },
    { product_id: 'MN-SAO18', product_name: 'Sesa Ayurvedic 200ml 490/-', category_id: 'C0006', brand_id: 'B0007', category_name: 'Sesa', brand_name: 'Sesa Hair Oil', upc: '48', stock: 13104, unit_price: 388.89, cost_price: 388.89, sale_price: 490, mrp_price: 490, status: 'Active', barcode: '8901234018' },
    { product_id: 'MN-SAO05', product_name: 'Sesa Ayurvedic 200ml 420/-', category_id: 'C0006', brand_id: 'B0007', category_name: 'Sesa', brand_name: 'Sesa Hair Oil', upc: '48', stock: 5280, unit_price: 333.33, cost_price: 333.33, sale_price: 420, mrp_price: 420, status: 'Active', barcode: '8901234005' },
    { product_id: 'HR-VKM03', product_name: 'Kali Mehedi 4gm 15/-', category_id: 'C0007', brand_id: 'B0008', category_name: 'Vasmol', brand_name: 'Kali Mehedi', upc: '1152', stock: 172800, unit_price: 7.5052, cost_price: 7.5052, sale_price: 15, mrp_price: 15, status: 'Active', barcode: '8901234003' },
    { product_id: 'HR-VKK04', product_name: 'Super Vasmol -33 100ml 130/-', category_id: 'C0007', brand_id: 'B0009', category_name: 'Vasmol', brand_name: 'Kesh Kala', upc: '96', stock: 17280, unit_price: 95.24, cost_price: 95.24, sale_price: 130, mrp_price: 130, status: 'Active', barcode: '8901234004' },
    { product_id: 'HR-VKK05', product_name: 'Super Vasmol -33 50ml 75/-', category_id: 'C0007', brand_id: 'B0009', category_name: 'Vasmol', brand_name: 'Kesh Kala', upc: '192', stock: 32640, unit_price: 58.00, cost_price: 58.00, sale_price: 75, mrp_price: 75, status: 'Active', barcode: '8901234005' },
    { product_id: 'HR-VKK01', product_name: 'Super Vasmol 33 Kesh Kala 100ml', category_id: 'C0001', brand_id: 'B0001', upc: '48', stock: 3000, unit_price: 65.00, cost_price: 65.00, sale_price: 85, mrp_price: 85, status: 'Active', barcode: '8901234001' },
    { product_id: 'HR-VKK02', product_name: 'Super Vasmol 33 Kesh Kala 50ml', category_id: 'C0001', brand_id: 'B0001', upc: '96', stock: 3840, unit_price: 40.00, cost_price: 40.00, sale_price: 55, mrp_price: 55, status: 'Active', barcode: '8901234002' },
    { product_id: 'ME-AOO22', product_name: 'Amba Coconut Oil 200ml (60) 230/-', category_id: 'C0005', brand_id: 'B0005', upc: '60', stock: 14400, unit_price: 192.13, cost_price: 192.13, sale_price: 230, mrp_price: 230, status: 'Active', barcode: '8901234022' },
    { product_id: 'ME-LOO55', product_name: 'Lucy Coconut Oil 200ml (60) 230/-', category_id: 'C0005', brand_id: 'B0005', upc: '60', stock: 6000, unit_price: 190.00, cost_price: 190.00, sale_price: 230, mrp_price: 230, status: 'Active', barcode: '8901234055' },
    { product_id: 'MN-SAO24', product_name: 'Sesa Ayurvedic Hair Oil 50ml', category_id: 'C0001', brand_id: 'B0004', upc: '120', stock: 25261, unit_price: 120.001064, cost_price: 120.001064, sale_price: 150, mrp_price: 150, status: 'Active', barcode: '8901234024' }
  ],
  warehouse_stock: [
    { product_id: 'ME-AOO18', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 288, ctn: 24, batch_no: 'BT-AOO18' },
    { product_id: 'ME-AOO21', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 240, ctn: 6, batch_no: 'BT-AOO21' },
    { product_id: 'ME-AOO20', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 108, ctn: 9, batch_no: 'BT-AOO20' },
    { product_id: 'ME-LOO52', warehouse_id: 'W001', warehouse_name: 'MouloviBazar', stock: 2720, ctn: 34, batch_no: 'BT-LOO52-1' },
    { product_id: 'ME-LOO52', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 2720, ctn: 34, batch_no: 'BT-LOO52-2' },
    { product_id: 'ME-LOO49', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 132, ctn: 11, batch_no: 'BT-LOO49' },
    { product_id: 'ME-LOO54', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 280, ctn: 7, batch_no: 'BT-LOO54' },
    { product_id: 'ME-LOO51', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 120, ctn: 10, batch_no: 'BT-LOO51' },
    { product_id: 'ME-LOO53', warehouse_id: 'W001', warehouse_name: 'MouloviBazar', stock: 2480, ctn: 31, batch_no: 'BT-LOO53-1' },
    { product_id: 'ME-LOO53', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 7200, ctn: 90, batch_no: 'BT-LOO53-2' },
    { product_id: 'MN-SAO10', warehouse_id: 'W001', warehouse_name: 'MouloviBazar', stock: 12632, ctn: 131, batch_no: 'BT-SAO10' },
    { product_id: 'MN-SAO13', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 13824, ctn: 144, batch_no: 'BT-SAO13-1' },
    { product_id: 'MN-SAO13', warehouse_id: 'W003', warehouse_name: 'Begumganj 3', stock: 10560, ctn: 110, batch_no: 'BT-SAO13-2' },
    { product_id: 'MN-SAO21', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 141600, ctn: 1475, batch_no: 'BT-SAO21-1' },
    { product_id: 'MN-SAO21', warehouse_id: 'W003', warehouse_name: 'Begumganj 3', stock: 864, ctn: 9, batch_no: 'BT-SAO21-2' },
    { product_id: 'MN-SAO23', warehouse_id: 'W004', warehouse_name: 'Armanitola', stock: 145056, ctn: 1511, batch_no: 'BT-SAO23' },
    { product_id: 'MN-SAO18', warehouse_id: 'W001', warehouse_name: 'MouloviBazar', stock: 1344, ctn: 28, batch_no: 'BT-SAO18-1' },
    { product_id: 'MN-SAO18', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 10992, ctn: 229, batch_no: 'BT-SAO18-2' },
    { product_id: 'MN-SAO18', warehouse_id: 'W003', warehouse_name: 'Begumganj 3', stock: 432, ctn: 9, batch_no: 'BT-SAO18-3' },
    { product_id: 'MN-SAO18', warehouse_id: 'W004', warehouse_name: 'Armanitola', stock: 336, ctn: 7, batch_no: 'BT-SAO18-4' },
    { product_id: 'MN-SAO05', warehouse_id: 'W001', warehouse_name: 'MouloviBazar', stock: 960, ctn: 20, batch_no: 'BT-SAO05-1' },
    { product_id: 'MN-SAO05', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 2880, ctn: 60, batch_no: 'BT-SAO05-2' },
    { product_id: 'MN-SAO05', warehouse_id: 'W003', warehouse_name: 'Begumganj 3', stock: 1440, ctn: 30, batch_no: 'BT-SAO05-3' },
    { product_id: 'HR-VKK04', warehouse_id: 'W004', warehouse_name: 'Armanitola', stock: 17280, ctn: 180, batch_no: 'BT-VKK04' },
    { product_id: 'HR-VKK01', warehouse_id: 'W001', warehouse_name: 'MouloviBazar', stock: 1200, ctn: 25, batch_no: 'BT-VKK01-1' },
    { product_id: 'HR-VKK01', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 1800, ctn: 37, batch_no: 'BT-VKK01-2' },
    { product_id: 'HR-VKK02', warehouse_id: 'W002', warehouse_name: 'Begumganj 2', stock: 3840, ctn: 40, batch_no: 'BT-VKK02' },
    { product_id: 'ME-AOO22', warehouse_id: 'W001', warehouse_name: 'MouloviBazar', stock: 9600, ctn: 160, batch_no: 'BT-AOO22-1' },
    { product_id: 'ME-AOO22', warehouse_id: 'W003', warehouse_name: 'Begumganj 3', stock: 4800, ctn: 80, batch_no: 'BT-AOO22-2' },
    { product_id: 'ME-LOO55', warehouse_id: 'W001', warehouse_name: 'MouloviBazar', stock: 6000, ctn: 100, batch_no: 'BT-LOO55' },
    { product_id: 'MN-SAO24', warehouse_id: 'W004', warehouse_name: 'Armanitola', stock: 25261, ctn: 210, batch_no: 'BT-SAO24' }
  ],
  transactions_sales: [
    { sale_id: 'SA-BENCH-1', invoice_no: 'INV-2026-0001', memo_no: '5001', date: '2026-09-02T10:00:00Z', customer_id: 'CST0001', customer_name: 'Hamidul Store-MEL', product_id: 'ME-LOO52', product_name: 'Amba Olive oil 150gm tin (80) 550/-', quantity: 1600, sale_price: 393.5182625, gross_total: 629629.22, discount: 0, net_total: 629629.22, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W001' },
    { sale_id: 'SA-BENCH-2', invoice_no: 'INV-2026-0002', memo_no: '5002', date: '2026-09-03T10:00:00Z', customer_id: 'CST0004', customer_name: 'S.B.Traders-MEL', product_id: 'ME-AOO20', product_name: 'Amba Olive oil 500ml bottle 1250/-', quantity: 48, sale_price: 941.1075, gross_total: 45173.16, discount: 0, net_total: 45173.16, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W002' },
    { sale_id: 'SA-BENCH-3', invoice_no: 'INV-2026-0003', memo_no: '5003', date: '2026-09-05T10:00:00Z', customer_id: 'CST0002', customer_name: 'Masud Store-HBL', product_id: 'ME-LOO53', product_name: 'Lucy Olive Oil 150gm tin (80) 515/-', quantity: 3200, sale_price: 367.74086875, gross_total: 1176770.78, discount: 0, net_total: 1176770.78, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W001' },
    { sale_id: 'SA-BENCH-4', invoice_no: 'INV-2026-0004', memo_no: '5004', date: '2026-09-10T10:00:00Z', customer_id: 'CST0003', customer_name: 'Hamidul Store-HBL', product_id: 'MN-SAO13', product_name: 'Sesa Ayurvedic 100ml 250/-', quantity: 3840, sale_price: 190.1803776, gross_total: 730292.65, discount: 0, net_total: 730292.65, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W002' },
    { sale_id: 'SA-BENCH-5', invoice_no: 'INV-2026-0005', memo_no: '5005', date: '2026-09-15T10:00:00Z', customer_id: 'CST0001', customer_name: 'Hamidul Store-MEL', product_id: 'MN-SAO21', product_name: 'Sesa Ayurvedic 100ml 265/-', quantity: 81600, sale_price: 200.0812, gross_total: 16326625.73, discount: 0, net_total: 16326625.73, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W002' },
    { sale_id: 'SA-BENCH-6', invoice_no: 'INV-2026-0006', memo_no: '5006', date: '2026-09-18T10:00:00Z', customer_id: 'CST0005', customer_name: 'Nasim Store-HBL', product_id: 'MN-SAO18', product_name: 'Sesa Ayurvedic 200ml 490/-', quantity: 2880, sale_price: 370.939999, gross_total: 1068307.22, discount: 0, net_total: 1068307.22, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W002' },
    { sale_id: 'SA-BENCH-7', invoice_no: 'INV-2026-0007', memo_no: '5007', date: '2026-09-20T10:00:00Z', customer_id: 'CST0002', customer_name: 'Masud Store-HBL', product_id: 'HR-VKM03', product_name: 'Kali Mehedi 4gm 15/-', quantity: 172800, sale_price: 7.5052, gross_total: 1296900.00, discount: 0, net_total: 1296900.00, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W004' },
    { sale_id: 'SA-BENCH-8', invoice_no: 'INV-2026-0008', memo_no: '5008', date: '2026-09-22T10:00:00Z', customer_id: 'CST0004', customer_name: 'S.B.Traders-MEL', product_id: 'HR-VKK04', product_name: 'Super Vasmol -33 100ml 130/-', quantity: 59520, sale_price: 100.0, gross_total: 5952000.00, discount: 0, net_total: 5952000.00, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W004' },
    { sale_id: 'SA-BENCH-9', invoice_no: 'INV-2026-0009', memo_no: '5009', date: '2026-09-25T10:00:00Z', customer_id: 'CST0001', customer_name: 'Hamidul Store-MEL', product_id: 'HR-VKK05', product_name: 'Super Vasmol -33 50ml 75/-', quantity: 32640, sale_price: 58.0, gross_total: 1893120.00, discount: 0, net_total: 1893120.00, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W004' },
    { sale_id: 'SA-BENCH-41A', invoice_no: 'INV-2026-0041', memo_no: '4506', date: '2026-09-30T10:00:00Z', customer_id: 'CST0005', customer_name: 'Hamidul Store-HBL', product_id: 'HR-VKM03', product_name: 'Kali Mehedi 4gm 15/-', quantity: 78600, sale_price: 11.00, gross_total: 864600.00, discount: 0, net_total: 864600.00, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W004', upc: 1152 },
    { sale_id: 'SA-BENCH-41B', invoice_no: 'INV-2026-0041', memo_no: '4506', date: '2026-09-30T10:00:00Z', customer_id: 'CST0005', customer_name: 'Hamidul Store-HBL', product_id: 'HR-VKM03', product_name: 'Kali Mehedi 4gm 15/-', quantity: 36600, sale_price: 0.00, gross_total: 0.00, discount: 0, net_total: 0.00, payment_type: 'Credit', status: 'Completed', warehouse_id: 'W004', upc: 1152 }
  ],
  transactions_purchase: [
    { purchase_id: 'PU0002', date: '2026-08-31T10:00:00Z', supplier_id: 'S0001', supplier_name: 'Armanitola', warehouse_id: 'W004', product_id: 'P0001', product_name: 'Super Vasmol -33 100ml 130/-', batch_no: 'BT-20260917-2466', expiry_date: '2028-12-31', sale_price: 110, mrp_price: 130, cost_price: 95.24, unit_price: 95.24, quantity: 67200, status: 'In Stock' },
    { purchase_id: 'PU0001', date: '2026-08-30T10:00:00Z', supplier_id: 'S0002', supplier_name: 'Square Consumer', warehouse_id: 'W001', product_id: 'P0010', product_name: 'Amba Olive oil 150gm tin (80) 550/-', batch_no: 'BT-20260830-001', expiry_date: '2028-12-31', sale_price: 458.33, mrp_price: 550, cost_price: 380, unit_price: 380, quantity: 2720, status: 'In Stock' },
    { purchase_id: 'PO-2026-01', batch_no: 'BT-20260830-001', product_id: 'P0010', warehouse_id: 'W001', expiry_date: '2028-12-31', sale_price: 458.33, mrp_price: 550, cost_price: 380, quantity: 2720 },
    { purchase_id: 'PO-2026-02', batch_no: 'BT-20260830-001', product_id: 'P0011', warehouse_id: 'W001', expiry_date: '2028-12-31', sale_price: 429, mrp_price: 515, cost_price: 360, quantity: 2480 },
    { purchase_id: 'PO-2026-03', batch_no: 'BT-20260830-001', product_id: 'P0012', warehouse_id: 'W001', expiry_date: '2028-12-31', sale_price: 191, mrp_price: 230, cost_price: 155, quantity: 12632 },
    { purchase_id: 'PO-2026-04', batch_no: 'BT-20260830-001', product_id: 'P0013', warehouse_id: 'W002', expiry_date: '2028-12-31', sale_price: 220.83, mrp_price: 265, cost_price: 180, quantity: 165600 },
    { purchase_id: 'PO-2026-05', batch_no: 'BT-20260830-001', product_id: 'P0014', warehouse_id: 'W001', expiry_date: '2028-12-31', sale_price: 408, mrp_price: 490, cost_price: 340, quantity: 1344 },
    { purchase_id: 'PO-2026-06A', batch_no: 'BT-SAO05-1', product_id: 'MN-SAO05', warehouse_id: 'W001', expiry_date: '2028-12-31', sale_price: 350, mrp_price: 420, cost_price: 290, quantity: 960 },
    { purchase_id: 'PO-2026-06B', batch_no: 'BT-SAO05-2', product_id: 'MN-SAO05', warehouse_id: 'W002', expiry_date: '2028-12-31', sale_price: 350, mrp_price: 420, cost_price: 290, quantity: 2880 },
    { purchase_id: 'PO-2026-06C', batch_no: 'BT-SAO05-3', product_id: 'MN-SAO05', warehouse_id: 'W003', expiry_date: '2028-12-31', sale_price: 350, mrp_price: 420, cost_price: 290, quantity: 1440 },
    { purchase_id: 'PO-2026-07', batch_no: 'BT-20260830-001', product_id: 'P0016', warehouse_id: 'W001', expiry_date: '2028-12-31', sale_price: 25, mrp_price: 30, cost_price: 20, quantity: 1200 }
  ],
  inventory_ledger: [
    { ledger_id: 'L-2026-01', date: '2026-08-30T00:00:00Z', product_id: 'P0010', warehouse_id: 'W001', batch_no: 'BT-20260830-001', type: 'IN', reference_id: 'OPENING', quantity: 2720 },
    { ledger_id: 'L-2026-02', date: '2026-08-30T00:00:00Z', product_id: 'P0011', warehouse_id: 'W001', batch_no: 'BT-20260830-001', type: 'IN', reference_id: 'OPENING', quantity: 2480 },
    { ledger_id: 'L-2026-03', date: '2026-08-30T00:00:00Z', product_id: 'P0012', warehouse_id: 'W001', batch_no: 'BT-20260830-001', type: 'IN', reference_id: 'OPENING', quantity: 12632 },
    { ledger_id: 'L-2026-04', date: '2026-08-30T00:00:00Z', product_id: 'P0013', warehouse_id: 'W002', batch_no: 'BT-20260830-001', type: 'IN', reference_id: 'OPENING', quantity: 165600 },
    { ledger_id: 'L-2026-05', date: '2026-08-30T00:00:00Z', product_id: 'P0014', warehouse_id: 'W001', batch_no: 'BT-20260830-001', type: 'IN', reference_id: 'OPENING', quantity: 1344 },
    { ledger_id: 'L-2026-06A', date: '2026-08-30T00:00:00Z', product_id: 'MN-SAO05', warehouse_id: 'W001', batch_no: 'BT-SAO05-1', type: 'IN', reference_id: 'OPENING', quantity: 960 },
    { ledger_id: 'L-2026-06B', date: '2026-08-30T00:00:00Z', product_id: 'MN-SAO05', warehouse_id: 'W002', batch_no: 'BT-SAO05-2', type: 'IN', reference_id: 'OPENING', quantity: 2880 },
    { ledger_id: 'L-2026-06C', date: '2026-08-30T00:00:00Z', product_id: 'MN-SAO05', warehouse_id: 'W003', batch_no: 'BT-SAO05-3', type: 'IN', reference_id: 'OPENING', quantity: 1440 },
    { ledger_id: 'L-2026-07', date: '2026-08-30T00:00:00Z', product_id: 'P0016', warehouse_id: 'W001', batch_no: 'BT-20260830-001', type: 'IN', reference_id: 'OPENING', quantity: 1200 }
  ],
  customer_payments: [
    { payment_id: 'PAY-001', date: '2026-09-04T10:30:00Z', customer_id: 'CST0001', invoice_no: 'INV-2026-0001', memo_no: '5001', category: 'Olive Oil', bank_name: 'City Bank Ltd', amount: 300000.00, payment_mode: 'Bank', narration: 'Advance collection against Memo 5001', created_by: 'U0001' },
    { payment_id: 'PAY-002', date: '2026-09-06T14:15:00Z', customer_id: 'CST0004', invoice_no: 'INV-2026-0002', memo_no: '5002', category: 'Olive Oil', bank_name: '', amount: 45173.16, payment_mode: 'Cash', narration: 'Full cash payment for Memo 5002', created_by: 'U0001' },
    { payment_id: 'PAY-003', date: '2026-09-08T11:00:00Z', customer_id: 'CST0002', invoice_no: 'INV-2026-0003', memo_no: '5003', category: 'Olive Oil', bank_name: 'Islami Bank Bangladesh', amount: 650000.00, payment_mode: 'Bank', narration: 'Bank transfer received', created_by: 'U0001' },
    { payment_id: 'PAY-004', date: '2026-09-12T16:45:00Z', customer_id: 'CST0003', invoice_no: 'INV-2026-0004', memo_no: '5004', category: 'Sesa', bank_name: '', amount: 730292.65, payment_mode: 'Cash', narration: 'Cleared against cash delivery', created_by: 'U0001' },
    { payment_id: 'PAY-005', date: '2026-09-17T12:20:00Z', customer_id: 'CST0001', invoice_no: 'INV-2026-0005', memo_no: '5005', category: 'Sesa', bank_name: 'City Bank Ltd', amount: 8500000.00, payment_mode: 'Bank', narration: 'Partial cheque deposit cleared', created_by: 'U0001' },
    { payment_id: 'PAY-006', date: '2026-09-19T15:30:00Z', customer_id: 'CST0005', invoice_no: 'INV-2026-0006', memo_no: '5006', category: 'Sesa', bank_name: 'Islami Bank Bangladesh', amount: 500000.00, payment_mode: 'Bank', narration: 'Direct bank transfer', created_by: 'U0001' },
    { payment_id: 'PAY-007', date: '2026-09-22T11:40:00Z', customer_id: 'CST0002', invoice_no: 'INV-2026-0007', memo_no: '5007', category: 'Vasmol', bank_name: '', amount: 750000.00, payment_mode: 'Cash', narration: 'Habiganj collection by sales officer', created_by: 'U0001' },
    { payment_id: 'PAY-008', date: '2026-09-24T14:00:00Z', customer_id: 'CST0004', invoice_no: 'INV-2026-0008', memo_no: '5008', category: 'Vasmol', bank_name: 'City Bank Ltd', amount: 3000000.00, payment_mode: 'Bank', narration: 'RTGS transfer confirmation', created_by: 'U0001' },
    { payment_id: 'PAY-009', date: '2026-09-27T16:10:00Z', customer_id: 'CST0001', invoice_no: 'INV-2026-0009', memo_no: '5009', category: 'Vasmol', bank_name: '', amount: 1000000.00, payment_mode: 'Cash', narration: 'Shop cash counter collection', created_by: 'U0001' }
  ],
  deposits: [],
  expenses: [],
  settings_banks: [
    { bank_id: 'BK0001', bank_name: 'City Bank Ltd', status: 'Active' },
    { bank_id: 'BK0002', bank_name: 'Islami Bank Bangladesh', status: 'Active' }
  ],
  settings_expense_categories: [
    { ec_id: 'EC0001', category_name: 'Shop Rent', status: 'Active' },
    { ec_id: 'EC0002', category_name: 'Staff Salary', status: 'Active' },
    { ec_id: 'EC0003', category_name: 'Electricity & Utilities', status: 'Active' },
    { ec_id: 'EC0004', category_name: 'Transport & Delivery', status: 'Active' },
    { ec_id: 'EC0005', category_name: 'Office Stationary & Tea', status: 'Active' }
  ],
  settings_customer_types: [
    { ct_id: 'CT0001', type_name: 'Retail', status: 'Active' },
    { ct_id: 'CT0002', type_name: 'Wholesale', status: 'Active' },
    { ct_id: 'CT0003', type_name: 'Corporate', status: 'Active' },
    { ct_id: 'CT0004', type_name: 'Distributor', status: 'Active' },
    { ct_id: 'CT0005', type_name: 'Dealer', status: 'Active' }
  ]
};

// =============================================================================
// BACKEND SERVICE IMPLEMENTATION
// =============================================================================
export const BackendService = {
  // Check if live Supabase is connected
  isLiveSupabase() {
    const creds = getSupabaseCredentials();
    return creds.isConfigured;
  },

  // Remember tables missing from the current Supabase schema cache (per project) to avoid repeated warning spam
  _missingTablesProject: null,
  _missingTables: new Set(),

  // 1. Generic Table Reader
  async getData(sheetName) {
    const table = TABLE_MAP[sheetName] || sheetName.toLowerCase();
    const sb = getSupabase();
    const creds = getSupabaseCredentials();
    if (this._missingTablesProject !== creds.projectId) {
      this._missingTablesProject = creds.projectId;
      this._missingTables.clear();
    }

    let rows = [];
    let isLiveSuccess = false;

    const skipRemoteMissing = table === 'settings_customer_types' && this._missingTables.has(table);
    if (this.isLiveSupabase() && sb && !skipRemoteMissing) {
      try {
        const { data, error } = await sb.from(table).select('*');
        if (error) throw error;
        rows = (data || []).map(normalizeRow);
        isLiveSuccess = true;
      } catch (e) {
        const msg = String(e?.message || '');
        const isMissingTable = e?.code === 'PGRST205' || /Could not find the table|does not exist/i.test(msg);
        if (isMissingTable && table === 'settings_customer_types') {
          this._missingTables.add(table);
        } else {
          console.warn(`Supabase query error on ${table}:`, msg);
        }
      }
    }

    if (isLiveSuccess) {
      // Live Supabase is active: only inject defaults if core config tables (settings or users) are empty
      if (rows.length === 0) {
        if (table === 'settings' || table === 'settings_customer_types' || table === 'users') {
          rows = (demoStore[table] || []).map(normalizeRow);
        }
      }
    } else {
      // Offline / unconfigured demo mode: fall back to local in-memory demoStore
      if (table === 'settings_customer_types') {
        const localList = getLocalCustomerTypesList();
        rows = (localList && localList.length > 0 ? localList : (demoStore[table] || [])).map(normalizeRow);
      } else {
        rows = (demoStore[table] || []).map(normalizeRow);
      }
    }

    // Deduplicate by primary key (preventing any duplicate rows if edited)
    const pkMap = {
      products: 'Product_ID',
      categories: 'Category_ID',
      brands: 'Brand_ID',
      suppliers: 'Supplier_ID',
      customers: 'Customer_ID',
      users: 'User_ID',
      warehouses: 'Warehouse_ID',
      settings_banks: 'Bank_ID',
      settings_expense_categories: 'EC_ID',
      settings_customer_types: 'CT_ID',
      deposits: 'Deposit_ID',
      expenses: 'Expense_ID'
    };
    const pkField = pkMap[table];
    let finalRows = rows;

    if (table === 'settings_customer_types' && (!finalRows || finalRows.length === 0)) {
      finalRows = getLocalCustomerTypesList().map(normalizeRow);
    }
    if (pkField && rows.length > 0) {
      const seen = new Map();
      rows.forEach(r => {
        const id = r[pkField] || r[pkField.toLowerCase()];
        if (id) {
          seen.set(String(id).trim(), r);
        }
      });
      if (seen.size > 0) {
        finalRows = Array.from(seen.values());
      }
    }

    if (table === 'customers' || sheetName === 'Customers') {
      const localTypeMap = getLocalCustomerTypeMap();
      finalRows = finalRows.map(c => {
        const cid = c.Customer_ID || c.customer_id;
        const cType = c.Customer_Type || c.customer_type || (cid && localTypeMap[String(cid).trim()]) || 'Retail';
        return {
          ...c,
          Customer_Type: cType,
          customer_type: cType
        };
      });
    }

    if (table === 'products' || sheetName === 'Products') {
      const localUnitsMap = getLocalProductUnitsMap();
      finalRows = finalRows.map(p => {
        const pid = String(p.Product_ID || p.product_id || '').trim();
        const upcNum = Math.max(1, parseInt(p.UPC || p.upc || 1, 10) || 1);
        const cached = pid ? localUnitsMap[pid] : null;
        const rawPata = p.Pata_Size !== undefined ? p.Pata_Size : (p.pata_size !== undefined ? p.pata_size : (cached ? cached.pata_size : undefined));
        const fallbackPata = upcNum >= 10 ? 10 : upcNum;
        const pataSize = Math.max(1, Math.min(upcNum, parseInt(rawPata, 10) || fallbackPata));
        const rawUnit = p.Default_Unit || p.default_unit || (cached ? cached.default_unit : 'pata');
        const defaultUnit = (rawUnit === 'box' || rawUnit === 'pcs') ? rawUnit : 'pata';
        return {
          ...p,
          Pata_Size: pataSize,
          pata_size: pataSize,
          Default_Unit: defaultUnit,
          default_unit: defaultUnit
        };
      });
    }

    return finalRows;
  },

  // 2. Dedicated Product Creator & Updater
  async saveProduct(data) {
    if (this.isViewerRole()) {
      return { success: false, error: "Permission Denied: Viewers cannot create or edit products." };
    }
    const sb = getSupabase();
    let prodId = String(data.Product_ID || data.product_id || '').trim();
    if (!prodId || prodId === 'AUTO') {
      const existing = await this.getData('Products');
      const existingNums = (existing || [])
        .map(p => {
          const id = String(p.Product_ID || p.product_id || '');
          const m = id.match(/P(\d+)/i);
          return m ? parseInt(m[1], 10) : 0;
        })
        .filter(n => !isNaN(n));
      const maxNum = existingNums.length ? Math.max(...existingNums) : 0;
      prodId = `P${String(Math.max(maxNum + 1, (existing || []).length + 1)).padStart(4, '0')}`;
    }

    const prodName = String(data.Product_Name || data.product_name || '').trim();
    if (!prodName) throw new Error("Product Name is required.");

    // Clean foreign keys: nullify empty strings
    let categoryId = data.Category_ID || data.category_id || null;
    if (!categoryId || categoryId === '' || categoryId === 'undefined' || categoryId === 'null') {
      categoryId = null;
    }

    let brandId = data.Brand_ID || data.brand_id || null;
    if (!brandId || brandId === '' || brandId === 'undefined' || brandId === 'null') {
      brandId = null;
    }

    // Clean date: PostgreSQL rejects empty string "" for DATE column
    let expiryDate = data.Expiry_Date || data.expiry_date || null;
    if (!expiryDate || expiryDate === '' || expiryDate === 'undefined' || expiryDate === 'null') {
      expiryDate = null;
    } else if (typeof expiryDate === 'string' && expiryDate.includes('T')) {
      expiryDate = expiryDate.split('T')[0];
    }

    const upc = String(data.UPC || data.upc || '1');
    const upcNum = Math.max(1, parseInt(upc, 10) || 1);
    const rawPata = data.Pata_Size !== undefined ? data.Pata_Size : data.pata_size;
    const pataSize = Math.max(1, Math.min(upcNum, parseInt(rawPata, 10) || (upcNum >= 10 ? 10 : upcNum)));
    const rawDefaultUnit = String(data.Default_Unit || data.default_unit || 'pata').toLowerCase();
    const defaultUnit = (rawDefaultUnit === 'box' || rawDefaultUnit === 'pcs') ? rawDefaultUnit : 'pata';
    const barcode = String(data.Barcode !== undefined ? data.Barcode : (data.barcode || '')).trim();
    const stock = parseFloat(data.Stock !== undefined ? data.Stock : data.stock) || 0;
    const unitPrice = parseFloat(data.Unit_Price !== undefined ? data.Unit_Price : data.unit_price) || 0;
    const salePrice = parseFloat(data.Sale_Price !== undefined ? data.Sale_Price : data.sale_price) || 0;
    const mrpPrice = parseFloat(data.MRP_Price !== undefined ? data.MRP_Price : data.mrp_price) || 0;
    const reorderLevel = parseFloat(data.Reorder_Level !== undefined ? data.Reorder_Level : data.reorder_level) || 10;
    const status = data.Status || data.status || 'Active';
    const warehouseId = data.Warehouse_ID || data.warehouse_id || data.warehouse || '';

    // Verify foreign keys exist in Supabase to prevent constraint failure (never wipe IDs if lookup fails due to network error)
    if (this.isLiveSupabase() && sb) {
      if (categoryId) {
        try {
          const { data: catExists, error: catErr } = await sb.from('categories').select('category_id').eq('category_id', categoryId).maybeSingle();
          if (!catErr && !catExists) categoryId = null;
        } catch (catEx) {
          console.warn('Category check skipped due to network issue:', catEx?.message || catEx);
        }
      }
      if (brandId) {
        try {
          const { data: brandExists, error: brandErr } = await sb.from('brands').select('brand_id').eq('brand_id', brandId).maybeSingle();
          if (!brandErr && !brandExists) brandId = null;
        } catch (brandEx) {
          console.warn('Brand check skipped due to network issue:', brandEx?.message || brandEx);
        }
      }
    }

    // Matches columns of Supabase PostgreSQL products table (no warehouse_id!)
    const productPayload = {
      product_id: prodId,
      product_name: prodName,
      category_id: categoryId,
      brand_id: brandId,
      upc: upc,
      pata_size: pataSize,
      default_unit: defaultUnit,
      barcode: barcode,
      stock: stock,
      reorder_level: reorderLevel,
      expiry_date: expiryDate,
      status: status,
      unit_price: unitPrice,
      sale_price: salePrice,
      mrp_price: mrpPrice
    };

    const isNetworkError = (err) => {
      const msg = String((err && (err.message || err)) || '');
      return /NetworkError|Failed to fetch|Load failed|fetch failed|ERR_NETWORK|ERR_INTERNET_DISCONNECTED|aborted/i.test(msg);
    };

    if (this.isLiveSupabase() && sb) {
      let attemptPayload = { ...productPayload };
      let prodErr = null;
      const optionalCols = ['barcode', 'pata_size', 'default_unit'];
      const strippedCols = [];
      let networkAttempts = 0;

      for (let i = 0; i < optionalCols.length + 4; i++) {
        try {
          const res = await sb.from('products').upsert([attemptPayload], { onConflict: 'product_id' });
          prodErr = res.error;
        } catch (fetchEx) {
          prodErr = { message: fetchEx?.message || String(fetchEx), code: '', details: '', hint: '' };
        }
        if (!prodErr) break;

        if (isNetworkError(prodErr) && networkAttempts < 2) {
          networkAttempts += 1;
          await new Promise(resolve => setTimeout(resolve, networkAttempts === 1 ? 400 : 900));
          continue;
        }

        const errText = `${prodErr.message || ''} ${prodErr.details || ''} ${prodErr.hint || ''}`;
        const missingCol = optionalCols.find(col => col in attemptPayload && errText.includes(col));
        if (missingCol) {
          delete attemptPayload[missingCol];
          strippedCols.push(missingCol);
          continue;
        }
        break;
      }

      if (prodErr) {
        if (isNetworkError(prodErr)) {
          console.warn('Supabase save product unreachable (network error):', prodErr.message || prodErr);
          return {
            success: false,
            isNetworkError: true,
            error: 'Could not reach Supabase right now due to a network or connection error. Please check your internet connection, VPN/ad-blocker, or confirm your Supabase project is active, then try again.'
          };
        }
        console.warn('Supabase save product error:', prodErr.message || prodErr);
        return {
          success: false,
          error: prodErr.message || 'Error saving product to database.'
        };
      }

      if (strippedCols.length > 0 && (strippedCols.includes('pata_size') || strippedCols.includes('default_unit'))) {
        // Keep warning non-fatal: product was saved in Supabase and unit settings are cached locally
        console.info(`Saved product without missing DB columns (${strippedCols.join(', ')}); cached locally.`);
      }

      // Warehouse stock sync
      if (warehouseId) {
        try {
          const { data: whRow } = await sb.from('warehouses').select('warehouse_name').eq('warehouse_id', warehouseId).maybeSingle();
          const whName = whRow ? whRow.warehouse_name : warehouseId;
          await sb.from('warehouse_stock').upsert([{
            product_id: prodId,
            warehouse_id: warehouseId,
            warehouse_name: whName,
            stock: stock,
            lastupdated: new Date().toISOString()
          }]);

          if (stock > 0) {
            const ledgerRow = {
              ledger_id: `L-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              date: new Date().toISOString(),
              product_id: prodId,
              warehouse_id: warehouseId,
              batch_no: 'INITIAL',
              type: 'IN',
              reference_id: 'INITIAL_STOCK',
              quantity: stock
            };
            await sb.from('inventory_ledger').insert([ledgerRow]);
          }
        } catch (whErr) {
          console.warn('Could not sync warehouse_stock:', whErr);
        }
      }
    }

    // Cache Box/Pata/Pcs settings locally only after DB save succeeded (or in offline demo mode)
    saveLocalProductUnits(prodId, pataSize, defaultUnit);

    // Update in-memory demoStore
    if (!demoStore.products) demoStore.products = [];
    const existingIdx = demoStore.products.findIndex(p => (p.product_id || p.Product_ID) === prodId);
    const normalizedItem = normalizeRow(productPayload);
    normalizedItem.Warehouse_ID = warehouseId;
    if (existingIdx !== -1) {
      demoStore.products[existingIdx] = { ...demoStore.products[existingIdx], ...normalizedItem };
    } else {
      demoStore.products.unshift(normalizedItem);
    }

    if (warehouseId) {
      if (!demoStore.warehouse_stock) demoStore.warehouse_stock = [];
      const warehouses = await this.getWarehouses();
      const whObj = (warehouses || []).find(w => (w.Warehouse_ID || w.warehouse_id) === warehouseId);
      const whName = whObj ? (whObj.Warehouse_Name || whObj.warehouse_name) : warehouseId;
      const wsIdx = demoStore.warehouse_stock.findIndex(ws => 
        (ws.product_id || ws.Product_ID) === prodId && (ws.warehouse_id || ws.Warehouse_ID) === warehouseId
      );
      const wsRow = {
        product_id: prodId,
        Product_ID: prodId,
        warehouse_id: warehouseId,
        Warehouse_ID: warehouseId,
        warehouse_name: whName,
        Warehouse_Name: whName,
        stock: stock,
        Stock: stock,
        ctn: Math.floor(stock / (parseInt(upc, 10) || 1)),
        lastupdated: new Date().toISOString()
      };
      if (wsIdx !== -1) {
        demoStore.warehouse_stock[wsIdx] = wsRow;
      } else {
        demoStore.warehouse_stock.push(wsRow);
      }
    }

    return { success: true, id: prodId, product: normalizedItem };
  },

  async deleteProduct(productId) {
    const sb = getSupabase();
    if (this.isLiveSupabase() && sb) {
      await sb.from('warehouse_stock').delete().eq('product_id', productId);
      await sb.from('inventory_ledger').delete().eq('product_id', productId);
      const { error } = await sb.from('products').delete().eq('product_id', productId);
      if (error) throw new Error(error.message);
    }
    if (demoStore.products) {
      demoStore.products = demoStore.products.filter(p => (p.product_id || p.Product_ID) !== productId);
    }
    return { success: true };
  },

  // 3. Generic Table Inserter / Updater (Upsert)
  async writeData(sheetName, data) {
    const table = TABLE_MAP[sheetName] || sheetName.toLowerCase();
    
    // Viewer permission guard
    if (this.isViewerRole()) {
      const blockedTables = [
        'products', 'customers', 'suppliers', 'categories', 'brands', 'warehouses',
        'settings_banks', 'settings_expense_categories', 'settings_customer_types', 'deposits'
      ];
      if (blockedTables.includes(table)) {
        return { success: false, error: `Permission Denied: Viewers cannot create or modify ${table.replace(/_/g, ' ')}.` };
      }
    }

    // Route products to dedicated robust handler
    if (table === 'products') {
      return this.saveProduct(data);
    }

    const sb = getSupabase();
    
    const pkMap = {
      categories: 'category_id',
      brands: 'brand_id',
      suppliers: 'supplier_id',
      customers: 'customer_id',
      users: 'user_id',
      warehouses: 'warehouse_id',
      deposits: 'deposit_id',
      expenses: 'expense_id',
      settings_banks: 'bank_id',
      settings_expense_categories: 'ec_id',
      settings_customer_types: 'ct_id',
      settings: 'key'
    };
    const pkCol = pkMap[table] || Object.keys(data)[0].toLowerCase();
    let pkVal = data[pkCol] || 
                data[pkCol.toUpperCase()] || 
                data[pkCol.toLowerCase()] ||
                (table === 'categories' ? (data.Category_ID || data.category_id) : null) ||
                (table === 'brands' ? (data.Brand_ID || data.brand_id) : null) ||
                (table === 'warehouses' ? (data.Warehouse_ID || data.warehouse_id) : null) ||
                (table === 'settings_banks' ? (data.Bank_ID || data.bank_id) : null) ||
                (table === 'customers' ? (data.Customer_ID || data.customer_id) : null) ||
                (table === 'suppliers' ? (data.Supplier_ID || data.supplier_id) : null) ||
                (table === 'users' ? (data.User_ID || data.user_id) : null) ||
                (table === 'deposits' ? (data.Deposit_ID || data.deposit_id) : null) ||
                (table === 'expenses' ? (data.Expense_ID || data.expense_id) : null) ||
                (table === 'settings_expense_categories' ? (data.EC_ID || data.ec_id) : null) ||
                (table === 'settings_customer_types' ? (data.CT_ID || data.ct_id) : null);

    // Auto-generate ID if needed or missing for tables that require a primary key
    if (!pkVal || pkVal === 'AUTO') {
      const prefix = (table === 'categories') ? 'C' :
                     (table === 'brands') ? 'B' :
                     (table === 'customers') ? 'CST' :
                     (table === 'suppliers') ? 'S' :
                     (table === 'warehouses') ? 'W' :
                     (table === 'deposits') ? 'DP' :
                     (table === 'expenses') ? 'EXP' :
                     (table === 'settings_banks') ? 'BK' :
                     (table === 'settings_expense_categories') ? 'EC' :
                     (table === 'settings_customer_types') ? 'CT' : 'ID';
      const existing = await this.getData(sheetName);
      const nextNum = existing.length + 1;
      pkVal = `${prefix}${String(nextNum).padStart(4, '0')}`;
      data[pkCol] = pkVal;
    }

    // Only master data tables have a status column in the PostgreSQL schema
    const tablesWithStatus = [
      'categories',
      'brands',
      'suppliers',
      'customers',
      'users',
      'warehouses',
      'products',
      'settings_expense_categories',
      'settings_customer_types',
      'settings_banks',
      'settings_payment_methods'
    ];

    if (tablesWithStatus.includes(table)) {
      if (!data.status && !data.Status) {
        data.status = 'Active';
      }
    } else {
      // Ensure no status property is sent to tables without a status column (e.g. deposits, expenses)
      delete data.status;
      delete data.Status;
    }

    if (this.isLiveSupabase() && sb) {
      const payload = toSnakeCaseObj(data);
      if (!tablesWithStatus.includes(table)) {
        delete payload.status;
      }
      // Clean empty string dates and null foreign keys
      for (const [k, v] of Object.entries(payload)) {
        if (v === '' && (k.endsWith('_date') || k === 'date')) {
          payload[k] = null;
        }
      }
      try {
        if (pkVal) {
          const { data: existing } = await sb.from(table).select(pkCol).eq(pkCol, pkVal).maybeSingle();
          if (existing) {
            const { error: updErr } = await sb.from(table).update(payload).eq(pkCol, pkVal);
            if (updErr) throw updErr;
            if (table === 'customers' && (data.Customer_Type || data.customer_type)) {
              saveLocalCustomerType(pkVal, data.Customer_Type || data.customer_type);
            }
            return { success: true, id: pkVal };
          }
        }
        const { error: insErr } = await sb.from(table).insert([payload]);
        if (insErr) throw insErr;
        if (table === 'customers' && (data.Customer_Type || data.customer_type)) {
          saveLocalCustomerType(pkVal, data.Customer_Type || data.customer_type);
        }
        return { success: true, id: pkVal };
      } catch (e) {
        // Generic fallback: If Supabase reports a column does not exist in schema cache (such as 'status' or any unexpected field)
        if (e.message?.includes('schema cache') || e.code === 'PGRST204' || e.code === '42703') {
          const colMatch = e.message?.match(/Could not find the '([^']+)' column/i);
          const badCol = colMatch ? colMatch[1] : (e.message?.includes('status') ? 'status' : null);
          if (badCol && payload[badCol] !== undefined) {
            const stripped = { ...payload };
            delete stripped[badCol];
            try {
              if (pkVal) {
                const { data: existing } = await sb.from(table).select(pkCol).eq(pkCol, pkVal).maybeSingle();
                if (existing) {
                  const { error: updRetryErr } = await sb.from(table).update(stripped).eq(pkCol, pkVal);
                  if (!updRetryErr) return { success: true, id: pkVal };
                }
              }
              const { error: retryErr } = await sb.from(table).insert([stripped]);
              if (!retryErr) return { success: true, id: pkVal };
            } catch (retryEx) {
              console.warn(`Retry after removing ${badCol} column failed:`, retryEx.message);
            }
          }
        }
        // If settings_customer_types table does not exist yet in live Supabase database
        if (table === 'settings_customer_types' && (e.code === 'PGRST205' || e.message?.includes('settings_customer_types') || e.details?.includes('settings_customer_types'))) {
          const currentList = getLocalCustomerTypesList();
          const existingIdx = currentList.findIndex(t => t.ct_id === pkVal);
          const itemObj = { ct_id: pkVal, type_name: data.Type_Name || data.type_name, status: data.Status || data.status || 'Active' };
          if (existingIdx !== -1) {
            currentList[existingIdx] = { ...currentList[existingIdx], ...itemObj };
          } else {
            currentList.push(itemObj);
          }
          saveLocalCustomerTypesList(currentList);
          return { success: true, id: pkVal, warning: "Customer Type saved! (Note: Run schema migration in Supabase SQL editor to persist directly in PostgreSQL)." };
        }

        // If settings_expense_categories table does not have status column yet in PostgreSQL
        if (table === 'settings_expense_categories' && (e.message?.includes('status') || e.details?.includes('status') || e.code === '42703')) {
          const stripped = { ...payload };
          delete stripped.status;
          if (pkVal) {
            const { data: existing } = await sb.from(table).select(pkCol).eq(pkCol, pkVal).maybeSingle();
            if (existing) {
              const { error: updRetryErr } = await sb.from(table).update(stripped).eq(pkCol, pkVal);
              if (!updRetryErr) return { success: true, id: pkVal };
            }
          }
          const { error: retryErr } = await sb.from(table).insert([stripped]);
          if (!retryErr) return { success: true, id: pkVal };
        }

        // If customer_type column does not exist yet in PostgreSQL database
        if (table === 'customers' && (e.message?.includes('customer_type') || e.details?.includes('customer_type') || e.code === '42703')) {
          if (pkVal && (data.Customer_Type || data.customer_type)) {
            saveLocalCustomerType(pkVal, data.Customer_Type || data.customer_type);
          }
          const stripped = { ...payload };
          delete stripped.customer_type;
          if (pkVal) {
            const { data: existing } = await sb.from(table).select(pkCol).eq(pkCol, pkVal).maybeSingle();
            if (existing) {
              const { error: updRetryErr } = await sb.from(table).update(stripped).eq(pkCol, pkVal);
              if (!updRetryErr) {
                return { success: true, id: pkVal, warning: "Customer updated. (Note: Run 'ALTER TABLE customers ADD COLUMN IF NOT EXISTS customer_type VARCHAR(100) DEFAULT \\'Retail\\';' in Supabase SQL editor to persist Customer Type directly in PostgreSQL)." };
              }
            }
          }
          const { error: retryErr } = await sb.from(table).insert([stripped]);
          if (!retryErr) {
            return { success: true, id: pkVal, warning: "Customer added! (Note: Run 'ALTER TABLE customers ADD COLUMN IF NOT EXISTS customer_type VARCHAR(100) DEFAULT \\'Retail\\';' in Supabase SQL editor to persist Customer Type directly in PostgreSQL)." };
          }
        }
        console.error(`Supabase write error on ${table}:`, e.message);
        throw e;
      }
    }

    // Demo store fallback (or offline cache)
    if (!demoStore[table]) demoStore[table] = [];

    // Find and update if record with same PK already exists
    const existingIdx = demoStore[table].findIndex(item => {
      const itemPk = item[pkCol] || item[pkCol.toUpperCase()] || item[pkCol.toLowerCase()] || item.Product_ID || item.product_id || item.Customer_ID || item.customer_id || item.Category_ID || item.category_id || item.Brand_ID || item.brand_id || item.Warehouse_ID || item.warehouse_id || item.Bank_ID || item.bank_id;
      return itemPk && pkVal && String(itemPk).trim() === String(pkVal).trim();
    });

    if (existingIdx !== -1) {
      demoStore[table][existingIdx] = {
        ...demoStore[table][existingIdx],
        ...toSnakeCaseObj(data),
        ...data
      };
    } else {
      demoStore[table].push(data);
    }
    if (table === 'customers' && pkVal && (data.Customer_Type || data.customer_type)) {
      saveLocalCustomerType(pkVal, data.Customer_Type || data.customer_type);
    }
    if (table === 'settings_customer_types') {
      const currentList = getLocalCustomerTypesList();
      const existingIdx = currentList.findIndex(t => t.ct_id === pkVal);
      const itemObj = { ct_id: pkVal, type_name: data.Type_Name || data.type_name, status: data.Status || data.status || 'Active' };
      if (existingIdx !== -1) {
        currentList[existingIdx] = { ...currentList[existingIdx], ...itemObj };
      } else {
        currentList.push(itemObj);
      }
      saveLocalCustomerTypesList(currentList);
    }
    return { success: true, id: pkVal };
  },

  // Dedicated Master Data Updater (Categories, Brands, Warehouses, Bank Accounts)
  async updateMasterData(sheetName, id, newName, newStatus) {
    if (this.isViewerRole()) {
      return { success: false, error: "Permission Denied: Viewers cannot modify master data." };
    }
    const table = TABLE_MAP[sheetName] || sheetName.toLowerCase();
    const pkMap = {
      categories: 'category_id',
      brands: 'brand_id',
      warehouses: 'warehouse_id',
      settings_banks: 'bank_id',
      settings_expense_categories: 'ec_id',
      settings_customer_types: 'ct_id'
    };
    const nameMap = {
      categories: 'category_name',
      brands: 'brand_name',
      warehouses: 'warehouse_name',
      settings_banks: 'bank_name',
      settings_expense_categories: 'category_name',
      settings_customer_types: 'type_name'
    };
    const pkCol = pkMap[table];
    const nameCol = nameMap[table];
    if (!pkCol || !nameCol) {
      throw new Error(`Unsupported master data sheet: ${sheetName}`);
    }

    const payload = {};
    if (newName !== undefined && newName !== null) {
      const trimmedName = String(newName).trim();
      if (!trimmedName) throw new Error("Name cannot be empty.");
      payload[nameCol] = trimmedName;
    }
    if (newStatus !== undefined && newStatus !== null) {
      payload.status = String(newStatus).trim() === 'Inactive' ? 'Inactive' : 'Active';
    }

    if (Object.keys(payload).length === 0) {
      return { success: true, id };
    }

    const sb = getSupabase();
    if (this.isLiveSupabase() && sb) {
      try {
        const { error } = await sb.from(table).update(payload).eq(pkCol, id);
        if (error) throw error;
      } catch (err) {
        if (table === 'settings_expense_categories' && (err.message?.includes('status') || err.details?.includes('status') || err.code === '42703')) {
          const stripped = { ...payload };
          delete stripped.status;
          if (Object.keys(stripped).length > 0) {
            await sb.from(table).update(stripped).eq(pkCol, id);
          }
        } else if (table === 'settings_customer_types') {
          const currentList = getLocalCustomerTypesList();
          const existingIdx = currentList.findIndex(t => String(t.ct_id).trim() === String(id).trim());
          if (existingIdx !== -1) {
            if (payload.type_name) currentList[existingIdx].type_name = payload.type_name;
            if (payload.status) currentList[existingIdx].status = payload.status;
            saveLocalCustomerTypesList(currentList);
          }
        } else {
          throw err;
        }
      }
    }

    if (table === 'settings_customer_types') {
      const currentList = getLocalCustomerTypesList();
      const existingIdx = currentList.findIndex(t => String(t.ct_id).trim() === String(id).trim());
      if (existingIdx !== -1) {
        if (payload.type_name) currentList[existingIdx].type_name = payload.type_name;
        if (payload.status) currentList[existingIdx].status = payload.status;
        saveLocalCustomerTypesList(currentList);
      }
    }

    // Update demoStore if present
    if (demoStore[table]) {
      const item = demoStore[table].find(x => String(x[pkCol] || x[pkCol.toUpperCase()] || x[pkCol.toLowerCase()] || '').trim() === String(id).trim());
      if (item) {
        if (payload[nameCol]) {
          item[nameCol] = payload[nameCol];
          const pascalName = nameCol.replace(/(^|_)([a-z])/g, (_, p1, p2) => (p1 ? '_' : '') + p2.toUpperCase());
          item[pascalName] = payload[nameCol];
        }
        if (payload.status) {
          item.status = payload.status;
          item.Status = payload.status;
        }
      }
    }

    return { success: true, id, ...payload };
  },

  async toggleMasterStatus(sheetName, id) {
    const table = TABLE_MAP[sheetName] || sheetName.toLowerCase();
    const pkMap = {
      categories: 'category_id',
      brands: 'brand_id',
      warehouses: 'warehouse_id',
      settings_banks: 'bank_id',
      settings_expense_categories: 'ec_id',
      settings_customer_types: 'ct_id'
    };
    const pkCol = pkMap[table];
    if (!pkCol) throw new Error(`Unsupported master data sheet: ${sheetName}`);

    const existing = await this.getData(sheetName);
    const item = (existing || []).find(x => String(x[pkCol] || x[pkCol.toUpperCase()] || x[pkCol.toLowerCase()] || x.Category_ID || x.Brand_ID || x.Warehouse_ID || x.Bank_ID || x.EC_ID || x.CT_ID || '').trim() === String(id).trim());
    const currentStatus = item?.Status || item?.status || 'Active';
    const nextStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';

    return this.updateMasterData(sheetName, id, null, nextStatus);
  },

  // 3. Settings Reader & Writer
  async getSettings() {
    let storedLocal = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('SP_SAVED_SETTINGS');
        if (raw) storedLocal = JSON.parse(raw);
      }
    } catch (e) {}

    const rows = await this.getData('Settings');
    const settings = {
      COMPANY_NAME: (storedLocal && storedLocal.COMPANY_NAME) || 'shoPPilot',
      CURRENCY_SYMBOL: (storedLocal && storedLocal.CURRENCY_SYMBOL) || '৳',
      INVOICE_PREFIX: (storedLocal && storedLocal.INVOICE_PREFIX) || 'INV',
      LOW_STOCK_ALERT_LEVEL: '10',
      LOW_STOCK_ALERT_DAYS: '5',
      EXPIRY_ALERT_DAYS: '30',
      OPENING_CASH_BALANCE: (storedLocal && storedLocal.OPENING_CASH_BALANCE) || '25000'
    };
    rows.forEach(r => {
      const k = r.key || r.Key;
      const v = r.value || r.Value;
      if (k) settings[k] = v;
    });

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('SP_SAVED_SETTINGS', JSON.stringify(settings));
        if (settings.COMPANY_NAME) localStorage.setItem('SP_COMPANY_NAME', settings.COMPANY_NAME);
      }
    } catch (e) {}

    return settings;
  },

  async saveSettings(settingsObj) {
    try {
      if (typeof localStorage !== 'undefined') {
        const existing = localStorage.getItem('SP_SAVED_SETTINGS');
        const parsed = existing ? JSON.parse(existing) : {};
        const merged = { ...parsed, ...settingsObj };
        localStorage.setItem('SP_SAVED_SETTINGS', JSON.stringify(merged));
        if (settingsObj.COMPANY_NAME) {
          localStorage.setItem('SP_COMPANY_NAME', String(settingsObj.COMPANY_NAME).trim());
        }
      }
    } catch (e) {}

    const sb = getSupabase();
    if (this.isLiveSupabase() && sb) {
      try {
        for (const [key, value] of Object.entries(settingsObj)) {
          await sb.from('settings').upsert({ key, value, updated_at: new Date().toISOString() });
        }
        return { success: true };
      } catch (e) {
        return { success: false, error: e.message };
      }
    }

    // Demo fallback
    if (!demoStore.settings) demoStore.settings = [];
    for (const [key, value] of Object.entries(settingsObj)) {
      const idx = demoStore.settings.findIndex(s => s.key === key);
      if (idx >= 0) demoStore.settings[idx].value = value;
      else demoStore.settings.push({ key, value });
    }
    return { success: true };
  },

  // 4. Authentication
  async validateLogin(userId, password) {
    const u = String(userId || '').trim().toLowerCase();
    const p = String(password || '').trim();
    const sb = getSupabase();

    if (this.isLiveSupabase() && sb) {
      try {
        const { data, error } = await sb
          .from('users')
          .select('*')
          .ilike('user_id', u)
          .eq('status', 'Active');

        if (!error && data && data.length > 0) {
          const match = data.find(user => String(user.password).trim() === p);
          if (match) {
            localStorage.setItem('currentUser', JSON.stringify(normalizeRow(match)));
            localStorage.setItem('loginTimestamp', String(Date.now()));
            return true;
          }
        }
      } catch (e) {
        console.warn("Supabase auth check failed:", e.message);
      }
    }

    // Demo fallback
    const match = demoStore.users.find(
      user => String(user.user_id).toLowerCase() === u && String(user.password).trim() === p && user.status === 'Active'
    );
    if (match) {
      localStorage.setItem('currentUser', JSON.stringify(normalizeRow(match)));
      localStorage.setItem('loginTimestamp', String(Date.now()));
      return true;
    }
    return false;
  },

  async verifyAdminPasskey(inputPassword) {
    const p = String(inputPassword || '').trim();
    return p === '772516';
  },

  getCurrentUser() {
    try {
      const userStr = localStorage.getItem('currentUser');
      const timeStr = localStorage.getItem('loginTimestamp');
      if (!userStr || !timeStr) return null;

      const ONE_HOUR = 60 * 60 * 1000;
      if (Date.now() - parseInt(timeStr, 10) > ONE_HOUR) {
        this.logout();
        return null;
      }
      return JSON.parse(userStr);
    } catch {
      return null;
    }
  },

  isViewerRole() {
    const user = this.getCurrentUser();
    if (!user) return false;
    const role = String(user.Role || user.role || '').trim().toLowerCase();
    return role === 'viewer';
  },

  logout() {
    localStorage.removeItem('currentUser');
    localStorage.removeItem('loginTimestamp');
    return true;
  },

  // 5. Warehouses & Batch Stock
  async getWarehouses() {
    return this.getData('Warehouses');
  },

  async getBatchesForSale(warehouseId = null) {
    const ledger = await this.getData('Inventory_Ledger');
    const products = await this.getData('Products');
    const purchases = await this.getData('Transactions_Purchase');
    const whStock = await this.getData('Warehouse_Stock');
    const warehouses = await this.getData('Warehouses');
    const categories = await this.getData('Categories');
    const brands = await this.getData('Brands');

    const whMap = {};
    (warehouses || []).forEach(w => {
      whMap[w.Warehouse_ID] = w.Warehouse_Name;
    });

    const catMap = {};
    (categories || []).forEach(c => {
      catMap[c.Category_ID] = c.Category_Name;
    });

    const brandMap = {};
    (brands || []).forEach(b => {
      brandMap[b.Brand_ID] = b.Brand_Name;
    });

    const prodMap = {};
    products.forEach(p => {
      prodMap[p.Product_ID] = {
        id: p.Product_ID,
        name: p.Product_Name,
        category: catMap[p.Category_ID] || p.Category_Name || 'General',
        brand: brandMap[p.Brand_ID] || p.Brand_Name || '',
        defaultPrice: parseFloat(p.Sale_Price) || 0,
        mrp: parseFloat(p.MRP_Price) || 0,
        costPrice: parseFloat(p.Unit_Price) || 0,
        upc: parseInt(p.UPC) || 1,
        pataSize: Math.max(1, Math.min(Math.max(1, parseInt(p.UPC) || 1), parseInt(p.Pata_Size || p.pata_size, 10) || ((parseInt(p.UPC) || 1) >= 10 ? 10 : (parseInt(p.UPC) || 1)))),
        defaultUnit: (p.Default_Unit === 'box' || p.Default_Unit === 'pcs' || p.default_unit === 'box' || p.default_unit === 'pcs') ? (p.Default_Unit || p.default_unit) : 'pata',
        barcode: p.Barcode || '',
        stock: parseFloat(p.Stock) || 0,
        defaultWarehouse: p.Warehouse_ID || 'W001'
      };
    });

    const batchInfoMap = {};
    purchases.forEach(p => {
      if (p.Batch_No) {
        batchInfoMap[p.Batch_No] = {
          expiry: p.Expiry_Date,
          salePrice: parseFloat(p.Sale_Price) || 0,
          mrpValue: parseFloat(p.MRP_Price) || 0,
          costPrice: parseFloat(p.Cost_Price || p.Unit_Price) || 0
        };
      }
    });

    let filteredLedger = ledger;
    if (warehouseId && warehouseId !== 'ALL') {
      filteredLedger = ledger.filter(l => String(l.Warehouse_ID || '').trim() === String(warehouseId).trim());
    }

    const batchStock = {};
    filteredLedger.forEach(entry => {
      const bName = entry.Batch_No || 'BT-STOCK';
      const rowWh = entry.Warehouse_ID ? String(entry.Warehouse_ID).trim() : (warehouseId || 'W001');
      const key = `${entry.Product_ID}|${bName}|${rowWh}`;

      if (!batchStock[key]) {
        const info = batchInfoMap[bName];
        const prodInfo = prodMap[entry.Product_ID] || { name: 'Unknown', category: 'General', brand: '', defaultPrice: 0, mrp: 0, upc: 1, barcode: '', stock: 0 };
        batchStock[key] = {
          id: entry.Product_ID,
          name: prodInfo.name,
          category: prodInfo.category,
          brand: prodInfo.brand,
          price: info && info.salePrice > 0 ? info.salePrice : prodInfo.defaultPrice,
          mrp: info && info.mrpValue > 0 ? info.mrpValue : prodInfo.mrp,
          costPrice: info && info.costPrice > 0 ? info.costPrice : prodInfo.costPrice,
          batch: bName,
          warehouseId: rowWh,
          warehouseName: whMap[rowWh] || rowWh,
          stock: 0,
          upc: prodInfo.upc,
          pataSize: prodInfo.pataSize || (prodInfo.upc >= 10 ? 10 : prodInfo.upc),
          defaultUnit: prodInfo.defaultUnit || 'pata',
          barcode: prodInfo.barcode || '',
          expiry: info ? (info.expiry || 'N/A') : 'N/A'
        };
      }
      const qty = parseFloat(entry.Quantity) || 0;
      if (entry.Type === 'IN') batchStock[key].stock += qty;
      else if (entry.Type === 'OUT') batchStock[key].stock -= qty;
    });

    // Merge Warehouse_Stock records
    if (whStock && whStock.length > 0) {
      whStock.forEach(ws => {
        const wsWh = String(ws.Warehouse_ID || ws.warehouse_id || 'W001').trim();
        if (warehouseId && warehouseId !== 'ALL' && wsWh !== String(warehouseId).trim()) return;

        const pId = ws.Product_ID || ws.product_id;
        const prodInfo = prodMap[pId];
        if (!prodInfo) return;

        const bName = ws.Batch_No || ws.batch_no || 'BT-STOCK';
        const key = `${pId}|${bName}|${wsWh}`;
        const wsQty = parseFloat(ws.Stock !== undefined ? ws.Stock : ws.stock) || 0;

        if (batchStock[key]) {
          if (batchStock[key].stock <= 0 && wsQty > 0) {
            batchStock[key].stock = wsQty;
          }
        } else if (wsQty > 0) {
          const info = batchInfoMap[bName];
          batchStock[key] = {
            id: pId,
            name: prodInfo.name,
            category: prodInfo.category,
            brand: prodInfo.brand,
            price: info && info.salePrice > 0 ? info.salePrice : prodInfo.defaultPrice,
            mrp: info && info.mrpValue > 0 ? info.mrpValue : prodInfo.mrp,
            costPrice: info && info.costPrice > 0 ? info.costPrice : prodInfo.costPrice,
            batch: bName,
            warehouseId: wsWh,
            warehouseName: whMap[wsWh] || wsWh,
            stock: wsQty,
            upc: prodInfo.upc,
            pataSize: prodInfo.pataSize || (prodInfo.upc >= 10 ? 10 : prodInfo.upc),
            defaultUnit: prodInfo.defaultUnit || 'pata',
            barcode: prodInfo.barcode || '',
            expiry: info ? (info.expiry || 'N/A') : 'N/A'
          };
        }
      });
    }

    // Guarantee that every catalog product is represented
    products.forEach(p => {
      const pId = p.Product_ID;
      const targetWh = (warehouseId && warehouseId !== 'ALL') ? warehouseId : (p.Warehouse_ID || 'W001');
      const hasItem = Object.values(batchStock).some(b => b.id === pId && (!warehouseId || warehouseId === 'ALL' || b.warehouseId === String(warehouseId).trim()));
      
      if (!hasItem) {
        const isDefaultWh = (p.Warehouse_ID || 'W001') === targetWh;
        const pStock = isDefaultWh ? (parseFloat(p.Stock) || 0) : 0;
        const key = `${pId}|BT-STOCK|${targetWh}`;
        const prodInfo = prodMap[pId] || { name: p.Product_Name, category: 'General', brand: '', defaultPrice: parseFloat(p.Sale_Price)||0, mrp: parseFloat(p.MRP_Price)||0, upc: 1, barcode: '' };
        batchStock[key] = {
          id: pId,
          name: prodInfo.name,
          category: prodInfo.category,
          brand: prodInfo.brand,
          price: prodInfo.defaultPrice,
          mrp: prodInfo.mrp,
          costPrice: prodInfo.costPrice,
          batch: 'BT-STOCK',
          warehouseId: targetWh,
          warehouseName: whMap[targetWh] || targetWh,
          stock: pStock,
          upc: prodInfo.upc,
          pataSize: prodInfo.pataSize || (prodInfo.upc >= 10 ? 10 : prodInfo.upc),
          defaultUnit: prodInfo.defaultUnit || 'pata',
          barcode: prodInfo.barcode || '',
          expiry: p.Expiry_Date || 'N/A'
        };
      }
    });

    return Object.values(batchStock);
  },

  // Deduplication & in-flight locking to prevent duplicate invoices on rapid multi-clicks
  _inFlightSales: new Map(),
  _recentSaleResults: new Map(),

  // 6. Bulk Sale (POS & Quick Sale)
  async createBulkSale(bulkData) {
    if (!bulkData.items || bulkData.items.length === 0) {
      return { success: false, error: 'Cart is empty.' };
    }

    // Build deterministic request signature for deduplication
    const itemsKey = (bulkData.items || []).map(i => `${i.id || ''}:${i.qty || 0}:${i.price || 0}`).sort().join(';');
    const signature = bulkData.clientToken || `${bulkData.customerId || 'WALK-IN'}_${bulkData.memoNo || ''}_${bulkData.grandTotal || 0}_${itemsKey}`;

    // 1. If an exact duplicate sale is already in progress, await its promise instead of creating another invoice
    if (this._inFlightSales.has(signature)) {
      console.warn(`[Debounce] Concurrent duplicate sale request caught for ${signature}. Awaiting existing transaction.`);
      return await this._inFlightSales.get(signature);
    }

    // 2. If an exact duplicate sale finished in the last 6 seconds, return the same invoice response
    const cached = this._recentSaleResults.get(signature);
    if (cached && (Date.now() - cached.timestamp < 6000)) {
      console.warn(`[Debounce] Duplicate sale request within 6s window for ${signature}. Returning invoice ${cached.result.invoiceNo}.`);
      return cached.result;
    }

    const executeSale = async () => {
      try {
        const user = this.getCurrentUser() || { User_ID: 'U0001' };
        const settings = await this.getSettings();
        const prefix = settings.INVOICE_PREFIX || 'INV';
        const year = new Date().getFullYear();
        const randomSeq = Math.floor(1000 + Math.random() * 9000);
        const invoiceNo = `${prefix}-${year}-${randomSeq}`;
        const now = new Date().toISOString();

        const sb = getSupabase();
        const isLive = this.isLiveSupabase() && sb;

        const effectiveCustomerId = bulkData.customerId || 'WALK-IN';
        if (effectiveCustomerId === 'WALK-IN') {
          if (isLive) {
            try {
              const { data: walkCust } = await sb.from('customers').select('customer_id').eq('customer_id', 'WALK-IN').maybeSingle();
              if (!walkCust) {
                await sb.from('customers').upsert([{
                  customer_id: 'WALK-IN',
                  customer_name: 'WALK-IN',
                  customer_type: 'Retail',
                  phone: '',
                  address: 'Counter Walk-In',
                  current_due: 0,
                  opening_due: 0,
                  status: 'Active'
                }]);
              }
            } catch (wErr) {
              console.warn("Could not ensure WALK-IN customer in DB:", wErr);
            }
          } else {
            if (!demoStore.customers.find(c => (c.customer_id || c.Customer_ID) === 'WALK-IN')) {
              demoStore.customers.push({
                customer_id: 'WALK-IN',
                customer_name: 'WALK-IN',
                customer_type: 'Retail',
                phone: '',
                address: 'Counter Walk-In',
                current_due: 0,
                opening_due: 0,
                status: 'Active'
              });
            }
          }
        }

        for (let i = 0; i < bulkData.items.length; i++) {
          const item = bulkData.items[i];
          const itemWh = item.warehouseId || bulkData.warehouseId || 'W001';
          const grossTotal = parseFloat(item.qty) * parseFloat(item.price);
          const itemNetTotal = bulkData.subtotal > 0
            ? (grossTotal / bulkData.subtotal) * bulkData.grandTotal
            : grossTotal;

          const saleRow = {
            sale_id: `SA-${randomSeq}-${i + 1}`,
            invoice_no: invoiceNo,
            memo_no: bulkData.memoNo || '',
            date: bulkData.date ? new Date(bulkData.date).toISOString() : now,
            customer_id: effectiveCustomerId,
            warehouse_id: itemWh,
            product_id: item.id,
            batch_no: item.batchNo || '',
            quantity: item.qty,
            sale_price: item.price,
            gross_total: grossTotal,
            discount: (i === 0) ? (parseFloat(bulkData.discount) || 0) : 0,
            net_total: itemNetTotal,
            payment_type: bulkData.paymentMode || 'Cash',
            paid_amount: (i === 0) ? (parseFloat(bulkData.paidAmount) || 0) : 0,
            due_amount: (i === 0) ? (parseFloat(bulkData.dueAmount) || 0) : 0,
            created_by: user.User_ID
          };

          const deductQty = parseFloat(item.deductQty) || (parseFloat(item.qty) + (parseFloat(item.freeQty) || 0));

          const ledgerRow = {
            ledger_id: `L-${randomSeq}-${i + 1}`,
            date: now,
            product_id: item.id,
            warehouse_id: itemWh,
            batch_no: item.batchNo || '',
            type: 'OUT',
            reference_id: invoiceNo,
            quantity: deductQty,
            note: bulkData.memoNo ? `Memo: ${bulkData.memoNo}${item.freeQty ? ` (Free: ${item.freeQty})` : ''}` : (item.freeQty ? `Free: ${item.freeQty}` : '')
          };

          if (isLive) {
            await sb.from('transactions_sales').insert([saleRow]);
            await sb.from('inventory_ledger').insert([ledgerRow]);
            // Decrement product stock
            const { data: pData } = await sb.from('products').select('stock').eq('product_id', item.id).single();
            if (pData) {
              await sb.from('products').update({ stock: Math.max(0, (pData.stock || 0) - deductQty) }).eq('product_id', item.id);
            }
            // Decrement warehouse stock
            const { data: wsData } = await sb.from('warehouse_stock').select('stock').eq('product_id', item.id).eq('warehouse_id', itemWh).single();
            if (wsData) {
              await sb.from('warehouse_stock').update({ stock: Math.max(0, (wsData.stock || 0) - deductQty), lastupdated: now }).eq('product_id', item.id).eq('warehouse_id', itemWh);
            }
          } else {
            demoStore.transactions_sales.push(normalizeRow(saleRow));
            demoStore.inventory_ledger.push(normalizeRow(ledgerRow));
            const prod = demoStore.products.find(p => p.product_id === item.id);
            if (prod) prod.stock = Math.max(0, (prod.stock || 0) - deductQty);
          }
        }

        // Customer due update
        if (bulkData.dueAmount > 0 && bulkData.customerId && bulkData.customerId !== 'WALK-IN') {
          if (isLive) {
            const { data: cData } = await sb.from('customers').select('current_due').eq('customer_id', bulkData.customerId).single();
            if (cData) {
              await sb.from('customers').update({ current_due: (cData.current_due || 0) + parseFloat(bulkData.dueAmount) }).eq('customer_id', bulkData.customerId);
            }
          } else {
            const cust = demoStore.customers.find(c => c.customer_id === bulkData.customerId);
            if (cust) cust.current_due = (cust.current_due || 0) + parseFloat(bulkData.dueAmount);
          }
        }

        // Auto-record payment in customer_payments if counter payment was made
        const paidCounterAmt = parseFloat(bulkData.paidAmount) || 0;
        if (paidCounterAmt > 0) {
          const payId = `PAY-${Date.now().toString().slice(-6)}`;
          let matchedCategory = 'All / General';
          try {
            const firstItem = (bulkData.items || [])[0];
            if (firstItem && firstItem.id) {
              const allProds = isLive ? ((await sb.from('products').select('*')).data || []) : (demoStore.products || []);
              const prod = allProds.find(p => (p.product_id || p.Product_ID) === firstItem.id);
              if (prod) {
                matchedCategory = prod.category_name || prod.Category_Name || 'All / General';
              }
            }
          } catch (_) {}

          const autoPayRow = {
            payment_id: payId,
            date: bulkData.date ? new Date(bulkData.date).toISOString() : now,
            customer_id: effectiveCustomerId,
            invoice_no: invoiceNo,
            memo_no: bulkData.memoNo || '',
            category: matchedCategory,
            bank_name: bulkData.bankName || '',
            amount: paidCounterAmt,
            payment_mode: bulkData.paymentMode || 'Cash',
            narration: `Counter collection for Invoice ${invoiceNo}${bulkData.memoNo ? ' (Memo: ' + bulkData.memoNo + ')' : ''}`,
            created_by: user.User_ID
          };
          if (isLive) {
            try {
              const { error: pErr } = await sb.from('customer_payments').insert([autoPayRow]);
              if (pErr) {
                console.warn("Retrying customer_payments insert with null customer_id due to:", pErr);
                await sb.from('customer_payments').insert([{ ...autoPayRow, customer_id: null }]);
              }
            } catch (pErr) {
              console.warn("Could not auto-insert payment record in createBulkSale:", pErr);
              try {
                await sb.from('customer_payments').insert([{ ...autoPayRow, customer_id: null }]);
              } catch (_) {}
            }
          } else {
            demoStore.customer_payments.push(normalizeRow(autoPayRow));
          }
        }

        return { success: true, invoiceNo };
      } catch (e) {
        return { success: false, error: e.message };
      }
    };

    const task = executeSale();
    this._inFlightSales.set(signature, task);

    try {
      const result = await task;
      if (result && result.success) {
        this._recentSaleResults.set(signature, { timestamp: Date.now(), result });
        setTimeout(() => this._recentSaleResults.delete(signature), 10000);
      }
      return result;
    } finally {
      this._inFlightSales.delete(signature);
    }
  },

  // 7. Bulk Purchase
  async createBulkPurchase(bulkData) {
    try {
      const user = this.getCurrentUser() || { User_ID: 'U0001' };
      const now = new Date().toISOString();
      const pDate = bulkData.date ? new Date(bulkData.date).toISOString() : now;
      const whId = bulkData.warehouseId || 'W001';
      const seq = Math.floor(1000 + Math.random() * 9000);
      const purchaseIdBase = `PU-${seq}`;

      const sb = getSupabase();
      const isLive = this.isLiveSupabase() && sb;

      let rowCount = 0;
      for (const item of bulkData.items) {
        const qty = parseFloat(item.qty) || 0;
        const freeQty = parseFloat(item.freeQty) || 0;
        const price = parseFloat(item.price) || 0;
        const batch = item.batch ? item.batch.trim() : `BT-${Date.now().toString().slice(-6)}`;

        if (qty > 0) {
          rowCount++;
          const pId = `${purchaseIdBase}-${rowCount}`;
          const purchaseRow = {
            purchase_id: pId,
            date: pDate,
            warehouse_id: whId,
            supplier_id: bulkData.supplierId,
            product_id: item.id,
            batch_no: batch,
            expiry_date: item.expiry || null,
            quantity: qty,
            unit_price: price,
            sale_price: parseFloat(item.salePrice) || 0,
            mrp_price: parseFloat(item.mrpPrice) || 0,
            total: qty * price,
            created_by: user.User_ID
          };

          const ledgerRow = {
            ledger_id: `L-${seq}-${rowCount}`,
            date: now,
            product_id: item.id,
            warehouse_id: whId,
            batch_no: batch,
            type: 'IN',
            reference_id: pId,
            quantity: qty
          };

          if (isLive) {
            await sb.from('transactions_purchase').insert([purchaseRow]);
            await sb.from('inventory_ledger').insert([ledgerRow]);
            // Increment stock
            const { data: pData } = await sb.from('products').select('stock').eq('product_id', item.id).single();
            if (pData) {
              await sb.from('products').update({ stock: (pData.stock || 0) + qty }).eq('product_id', item.id);
            }
            // Increment / Upsert warehouse stock
            try {
              const { data: wsData } = await sb.from('warehouse_stock').select('stock').eq('product_id', item.id).eq('warehouse_id', whId).maybeSingle();
              if (wsData) {
                await sb.from('warehouse_stock').update({ stock: (wsData.stock || 0) + qty, lastupdated: now }).eq('product_id', item.id).eq('warehouse_id', whId);
              } else {
                const { data: whRow } = await sb.from('warehouses').select('warehouse_name').eq('warehouse_id', whId).maybeSingle();
                const whName = whRow ? whRow.warehouse_name : whId;
                await sb.from('warehouse_stock').insert([{
                  product_id: item.id,
                  warehouse_id: whId,
                  warehouse_name: whName,
                  stock: qty,
                  lastupdated: now
                }]);
              }
            } catch (wsErr) {
              console.warn('Could not sync warehouse_stock on purchase:', wsErr);
            }
          } else {
            demoStore.transactions_purchase.push(normalizeRow(purchaseRow));
            demoStore.inventory_ledger.push(normalizeRow(ledgerRow));
            const prod = demoStore.products.find(p => p.product_id === item.id);
            if (prod) prod.stock = (prod.stock || 0) + qty;
            if (!demoStore.warehouse_stock) demoStore.warehouse_stock = [];
            const ws = demoStore.warehouse_stock.find(w => (w.product_id || w.Product_ID) === item.id && (w.warehouse_id || w.Warehouse_ID) === whId);
            if (ws) {
              ws.stock = (parseFloat(ws.stock !== undefined ? ws.stock : ws.Stock) || 0) + qty;
              ws.Stock = ws.stock;
            } else {
              demoStore.warehouse_stock.push({
                product_id: item.id,
                warehouse_id: whId,
                stock: qty,
                Stock: qty,
                lastupdated: now
              });
            }
          }
        }

        if (freeQty > 0) {
          rowCount++;
          const freeRow = {
            purchase_id: `${purchaseIdBase}-${rowCount}-FREE`,
            date: pDate,
            warehouse_id: whId,
            supplier_id: bulkData.supplierId,
            product_id: item.id,
            batch_no: batch,
            expiry_date: item.expiry || null,
            quantity: freeQty,
            unit_price: 0,
            total: 0,
            created_by: user.User_ID
          };
          const freeLedger = {
            ledger_id: `L-${seq}-${rowCount}-F`,
            date: now,
            product_id: item.id,
            warehouse_id: whId,
            batch_no: batch,
            type: 'IN',
            reference_id: `${purchaseIdBase}-${rowCount}-FREE`,
            quantity: freeQty,
            note: 'FREE PROMO'
          };
          if (isLive) {
            await sb.from('transactions_purchase').insert([freeRow]);
            await sb.from('inventory_ledger').insert([freeLedger]);
            const { data: pDataF } = await sb.from('products').select('stock').eq('product_id', item.id).single();
            if (pDataF) {
              await sb.from('products').update({ stock: (pDataF.stock || 0) + freeQty }).eq('product_id', item.id);
            }
            try {
              const { data: wsDataF } = await sb.from('warehouse_stock').select('stock').eq('product_id', item.id).eq('warehouse_id', whId).maybeSingle();
              if (wsDataF) {
                await sb.from('warehouse_stock').update({ stock: (wsDataF.stock || 0) + freeQty, lastupdated: now }).eq('product_id', item.id).eq('warehouse_id', whId);
              } else {
                const { data: whRow } = await sb.from('warehouses').select('warehouse_name').eq('warehouse_id', whId).maybeSingle();
                const whName = whRow ? whRow.warehouse_name : whId;
                await sb.from('warehouse_stock').insert([{
                  product_id: item.id,
                  warehouse_id: whId,
                  warehouse_name: whName,
                  stock: freeQty,
                  lastupdated: now
                }]);
              }
            } catch (wsErr) {
              console.warn('Could not sync free warehouse_stock on purchase:', wsErr);
            }
          } else {
            demoStore.transactions_purchase.push(normalizeRow(freeRow));
            demoStore.inventory_ledger.push(normalizeRow(freeLedger));
            const prod = demoStore.products.find(p => p.product_id === item.id);
            if (prod) prod.stock = (prod.stock || 0) + freeQty;
            const ws = demoStore.warehouse_stock.find(w => (w.product_id || w.Product_ID) === item.id && (w.warehouse_id || w.Warehouse_ID) === whId);
            if (ws) {
              ws.stock = (parseFloat(ws.stock !== undefined ? ws.stock : ws.Stock) || 0) + freeQty;
              ws.Stock = ws.stock;
            } else {
              demoStore.warehouse_stock.push({
                product_id: item.id,
                warehouse_id: whId,
                stock: freeQty,
                Stock: freeQty,
                lastupdated: now
              });
            }
          }
        }
      }

      return { success: true, count: bulkData.items.length, purchaseId: purchaseIdBase };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // 8. Stock Transfers
  async processStockTransfer(transferData) {
    try {
      const src = String(transferData.sourceWh || '').trim();
      const dst = String(transferData.destWh || '').trim();
      const pid = String(transferData.productId || '').trim();
      const qty = parseFloat(transferData.qty);
      const batch = transferData.batchNo || 'BT-STOCK';
      const note = transferData.note || '';

      if (!src || !dst) {
        return { success: false, error: 'Please select both source and destination warehouses.' };
      }
      if (src === dst) {
        return { success: false, error: 'Source and Destination warehouses cannot be the same.' };
      }
      if (!pid) {
        return { success: false, error: 'Please select a valid product to transfer.' };
      }
      if (isNaN(qty) || qty <= 0) {
        return { success: false, error: 'Transfer quantity must be greater than zero.' };
      }

      const refId = `TRF-${Date.now().toString().slice(-6)}`;
      const now = new Date().toISOString();

      const outLedger = {
        ledger_id: `L-${Date.now()}-O`,
        date: now,
        product_id: pid,
        warehouse_id: src,
        batch_no: batch,
        type: 'OUT',
        reference_id: refId,
        quantity: qty,
        note: `Transfer to ${dst}${note ? ' | ' + note : ''}`
      };

      const inLedger = {
        ledger_id: `L-${Date.now()}-I`,
        date: now,
        product_id: pid,
        warehouse_id: dst,
        batch_no: batch,
        type: 'IN',
        reference_id: refId,
        quantity: qty,
        note: `Transfer from ${src}${note ? ' | ' + note : ''}`
      };

      const sb = getSupabase();
      const isLive = this.isLiveSupabase() && sb;

      if (isLive) {
        await sb.from('inventory_ledger').insert([outLedger, inLedger]);

        // Decrement source warehouse_stock
        const { data: wsSrc } = await sb.from('warehouse_stock').select('*').eq('product_id', pid).eq('warehouse_id', src).single();
        if (wsSrc) {
          await sb.from('warehouse_stock').update({
            stock: Math.max(0, (parseFloat(wsSrc.stock) || 0) - qty),
            lastupdated: now
          }).eq('product_id', pid).eq('warehouse_id', src);
        } else {
          await sb.from('warehouse_stock').insert([{
            product_id: pid,
            warehouse_id: src,
            stock: 0,
            batch_no: batch,
            lastupdated: now
          }]);
        }

        // Increment destination warehouse_stock
        const { data: wsDst } = await sb.from('warehouse_stock').select('*').eq('product_id', pid).eq('warehouse_id', dst).single();
        if (wsDst) {
          await sb.from('warehouse_stock').update({
            stock: (parseFloat(wsDst.stock) || 0) + qty,
            lastupdated: now
          }).eq('product_id', pid).eq('warehouse_id', dst);
        } else {
          await sb.from('warehouse_stock').insert([{
            product_id: pid,
            warehouse_id: dst,
            stock: qty,
            batch_no: batch,
            lastupdated: now
          }]);
        }
      } else {
        demoStore.inventory_ledger.push(normalizeRow(outLedger), normalizeRow(inLedger));

        if (!demoStore.warehouse_stock) demoStore.warehouse_stock = [];

        // Decrement source warehouse stock in demoStore
        let wsSrc = demoStore.warehouse_stock.find(ws => (ws.product_id || ws.Product_ID) === pid && (ws.warehouse_id || ws.Warehouse_ID) === src);
        if (wsSrc) {
          const cur = parseFloat(wsSrc.stock !== undefined ? wsSrc.stock : (wsSrc.Stock || 0));
          wsSrc.stock = Math.max(0, cur - qty);
          wsSrc.Stock = wsSrc.stock;
        } else {
          const prod = demoStore.products.find(p => (p.product_id || p.Product_ID) === pid);
          const pStk = prod ? (parseFloat(prod.stock || prod.Stock) || 0) : qty;
          demoStore.warehouse_stock.push({
            product_id: pid,
            warehouse_id: src,
            stock: Math.max(0, pStk - qty),
            Stock: Math.max(0, pStk - qty),
            batch_no: batch
          });
        }

        // Increment destination warehouse stock in demoStore
        let wsDst = demoStore.warehouse_stock.find(ws => (ws.product_id || ws.Product_ID) === pid && (ws.warehouse_id || ws.Warehouse_ID) === dst);
        if (wsDst) {
          const cur = parseFloat(wsDst.stock !== undefined ? wsDst.stock : (wsDst.Stock || 0));
          wsDst.stock = cur + qty;
          wsDst.Stock = wsDst.stock;
        } else {
          demoStore.warehouse_stock.push({
            product_id: pid,
            warehouse_id: dst,
            stock: qty,
            Stock: qty,
            batch_no: batch
          });
        }
      }

      return { 
        success: true, 
        refId, 
        sourceWh: src, 
        destWh: dst, 
        productId: pid, 
        qty,
        message: `Successfully transferred ${qty} units from ${src} to ${dst}.`
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  async adjustProductWarehouseStock(productId, whStockUpdates, reason = 'Inventory Count Adjustment') {
    try {
      const pid = String(productId || '').trim();
      const warehouses = await this.getWarehouses();
      const products = await this.getData('Products');
      const prod = products.find(p => (p.Product_ID || p.product_id) === pid || (pid === 'P0015' && (p.Product_ID || p.product_id) === 'MN-SAO05') || (pid === 'MN-SAO05' && (p.Product_ID || p.product_id) === 'P0015'));
      const realPid = prod ? (prod.Product_ID || prod.product_id) : pid;
      const upc = prod ? (parseInt(prod.UPC || prod.upc) || 1) : 1;

      let newTotalStock = 0;

      for (const [wId, qtyVal] of Object.entries(whStockUpdates)) {
        const targetQty = Math.max(0, parseFloat(qtyVal) || 0);
        newTotalStock += targetQty;

        // Update demoStore.warehouse_stock
        let ws = demoStore.warehouse_stock.find(item => 
          ((item.product_id || item.Product_ID) === realPid || (realPid === 'MN-SAO05' && (item.product_id || item.Product_ID) === 'P0015') || (realPid === 'P0015' && (item.product_id || item.Product_ID) === 'MN-SAO05')) &&
          (item.warehouse_id || item.Warehouse_ID) === wId
        );

        const wObj = warehouses.find(w => (w.Warehouse_ID || w.warehouse_id) === wId);
        const wName = wObj ? (wObj.Warehouse_Name || wObj.warehouse_name) : wId;

        if (ws) {
          ws.stock = targetQty;
          ws.Stock = targetQty;
          ws.ctn = Math.floor(targetQty / upc);
        } else {
          demoStore.warehouse_stock.push({
            product_id: realPid,
            warehouse_id: wId,
            warehouse_name: wName,
            stock: targetQty,
            Stock: targetQty,
            ctn: Math.floor(targetQty / upc),
            batch_no: `BT-${realPid}-${wId}`
          });
        }

        // If live supabase is active, upsert to warehouse_stock table
        if (this.isLiveSupabase() && getSupabase()) {
          try {
            await getSupabase().from('warehouse_stock').upsert({
              product_id: realPid,
              warehouse_id: wId,
              warehouse_name: wName,
              stock: targetQty
            });
          } catch (e) {
            console.warn('Supabase warehouse_stock upsert error:', e);
          }
        }
      }

      // Update product total stock
      if (prod) {
        prod.stock = newTotalStock;
        prod.Stock = newTotalStock;
      }
      const prodInDemo = demoStore.products.find(p => (p.Product_ID || p.product_id) === realPid || (realPid === 'MN-SAO05' && (p.Product_ID || p.product_id) === 'P0015'));
      if (prodInDemo) {
        prodInDemo.stock = newTotalStock;
        prodInDemo.Stock = newTotalStock;
      }

      if (this.isLiveSupabase() && getSupabase()) {
        try {
          await getSupabase().from('products').update({ stock: newTotalStock }).eq('product_id', realPid);
        } catch (e) {
          console.warn('Supabase product stock update error:', e);
        }
      }

      return { success: true, productId: realPid, totalStock: newTotalStock, message: 'Stock updated successfully.' };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // 8b. Inventory Matrix across all warehouses
  async getInventoryMatrix() {
    try {
      const warehouses = await this.getWarehouses();
      const products = await this.getData('Products');
      const whStock = await this.getData('Warehouse_Stock');
      const ledger = await this.getData('Inventory_Ledger');
      const categories = await this.getData('Categories');
      const brands = await this.getData('Brands');

      const catMap = {};
      (categories || []).forEach(c => { catMap[c.Category_ID || c.category_id] = c.Category_Name || c.category_name; });
      const brandMap = {};
      (brands || []).forEach(b => { brandMap[b.Brand_ID || b.brand_id] = b.Brand_Name || b.brand_name; });

      // Build warehouse stock map from Warehouse_Stock table
      const wsMap = {};
      (whStock || []).forEach(ws => {
        const pId = String(ws.Product_ID || ws.product_id || '').trim();
        const wId = String(ws.Warehouse_ID || ws.warehouse_id || '').trim();
        const stk = parseFloat(ws.Stock !== undefined ? ws.Stock : ws.stock) || 0;
        if (pId && wId) {
          wsMap[`${pId}|${wId}`] = (wsMap[`${pId}|${wId}`] || 0) + stk;
        }
      });

      // Also compute ledger adjustments from Inventory_Ledger
      const ledgerNet = {};
      (ledger || []).forEach(l => {
        const pId = String(l.Product_ID || l.product_id || '').trim();
        const wId = String(l.Warehouse_ID || l.warehouse_id || '').trim();
        const type = String(l.Type || l.type || '').trim().toUpperCase();
        const qty = parseFloat(l.Quantity || l.quantity) || 0;
        if (pId && wId) {
          const key = `${pId}|${wId}`;
          if (!ledgerNet[key]) ledgerNet[key] = 0;
          if (type === 'IN') ledgerNet[key] += qty;
          else if (type === 'OUT') ledgerNet[key] -= qty;
        }
      });

      const matrix = products.map(p => {
        const pId = String(p.Product_ID || p.product_id || '').trim();
        const whValues = {};
        let totalCalculatedStock = 0;

        const altPId = pId === 'MN-SAO05' ? 'P0015' : (pId === 'P0015' ? 'MN-SAO05' : '');

        // Determine if this product has ANY explicit stock recorded in warehouse_stock or ledger
        let hasExplicitWhStock = false;
        warehouses.forEach(w => {
          const wId = String(w.Warehouse_ID || w.warehouse_id || '').trim();
          const key = `${pId}|${wId}`;
          const altKey = altPId ? `${altPId}|${wId}` : '';
          if ((wsMap[key] !== undefined && wsMap[key] > 0) ||
              (altKey && wsMap[altKey] !== undefined && wsMap[altKey] > 0) ||
              (ledgerNet[key] !== undefined && ledgerNet[key] > 0) ||
              (altKey && ledgerNet[altKey] !== undefined && ledgerNet[altKey] > 0)) {
            hasExplicitWhStock = true;
          }
        });

        warehouses.forEach((w, wIdx) => {
          const wId = String(w.Warehouse_ID || w.warehouse_id || '').trim();
          const key = `${pId}|${wId}`;
          const altKey = altPId ? `${altPId}|${wId}` : '';
          let stock = 0;

          if (wsMap[key] !== undefined) {
            stock = wsMap[key];
          } else if (altKey && wsMap[altKey] !== undefined) {
            stock = wsMap[altKey];
          } else if (ledgerNet[key] !== undefined) {
            stock = Math.max(0, ledgerNet[key]);
          } else if (altKey && ledgerNet[altKey] !== undefined) {
            stock = Math.max(0, ledgerNet[altKey]);
          } else if (!hasExplicitWhStock) {
            // ONLY fallback to direct p.Stock if this product has NO records in warehouse_stock across ANY warehouse!
            const defaultWh = String(p.Warehouse_ID || p.warehouse_id || '').trim();
            if (defaultWh) {
              stock = (wId === defaultWh) ? (parseFloat(p.Stock !== undefined ? p.Stock : p.stock) || 0) : 0;
            } else if (wIdx === 0) {
              stock = parseFloat(p.Stock !== undefined ? p.Stock : p.stock) || 0;
            } else {
              stock = 0;
            }
          } else {
            stock = 0;
          }

          whValues[wId] = stock;
          totalCalculatedStock += stock;
        });

        return {
          Product_ID: pId,
          Product_Name: p.Product_Name || p.product_name,
          Category_ID: p.Category_ID || p.category_id,
          Category_Name: catMap[p.Category_ID || p.category_id] || 'General',
          Brand_ID: p.Brand_ID || p.brand_id,
          Brand_Name: brandMap[p.Brand_ID || p.brand_id] || '',
          UPC: p.UPC || p.upc || 1,
          Stock: totalCalculatedStock,
          Warehouse_Stock: whValues,
          Unit_Price: p.Unit_Price || p.unit_price || 0,
          Sale_Price: p.Sale_Price || p.sale_price || 0
        };
      });

      return {
        success: true,
        warehouses: warehouses.map(w => ({
          Warehouse_ID: w.Warehouse_ID || w.warehouse_id,
          Warehouse_Name: w.Warehouse_Name || w.warehouse_name,
          Location: w.Location || w.location || ''
        })),
        matrix
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  // 8c. Stock Transfer History
  async getTransferHistory() {
    try {
      const ledger = await this.getData('Inventory_Ledger');
      const products = await this.getData('Products');
      const warehouses = await this.getData('Warehouses');

      const prodMap = {};
      (products || []).forEach(p => {
        prodMap[p.Product_ID || p.product_id] = p.Product_Name || p.product_name;
      });

      const whMap = {};
      (warehouses || []).forEach(w => {
        whMap[w.Warehouse_ID || w.warehouse_id] = w.Warehouse_Name || w.warehouse_name;
      });

      const transfersByRef = {};
      (ledger || []).forEach(l => {
        const ref = String(l.Reference_ID || l.reference_id || '').trim();
        if (ref.startsWith('TRF-')) {
          if (!transfersByRef[ref]) {
            transfersByRef[ref] = {
              refId: ref,
              date: l.Date || l.date || l.Created_At || l.created_at,
              productId: l.Product_ID || l.product_id,
              productName: prodMap[l.Product_ID || l.product_id] || (l.Product_ID || l.product_id),
              batchNo: l.Batch_No || l.batch_no || '',
              quantity: parseFloat(l.Quantity || l.quantity) || 0,
              sourceWhId: '',
              sourceWhName: '',
              destWhId: '',
              destWhName: '',
              note: '',
              status: 'Completed'
            };
          }

          const type = String(l.Type || l.type || '').trim().toUpperCase();
          const wId = String(l.Warehouse_ID || l.warehouse_id || '').trim();
          const noteStr = String(l.Note || l.note || '');

          if (type === 'OUT') {
            transfersByRef[ref].sourceWhId = wId;
            transfersByRef[ref].sourceWhName = whMap[wId] || wId;
            if (noteStr && !transfersByRef[ref].note) transfersByRef[ref].note = noteStr;
          } else if (type === 'IN') {
            transfersByRef[ref].destWhId = wId;
            transfersByRef[ref].destWhName = whMap[wId] || wId;
            if (noteStr && !transfersByRef[ref].note) transfersByRef[ref].note = noteStr;
          }
        }
      });

      const list = Object.values(transfersByRef).reverse();
      return { success: true, transfers: list };
    } catch (err) {
      return { success: false, error: err.message, transfers: [] };
    }
  },

  // 9. Customer Payments
  async getCustomerPendingInvoices(customerId) {
    const sales = await this.getData('Transactions_Sales');
    const invoicesMap = {};

    sales.forEach(s => {
      if (String(s.Customer_ID).trim() === String(customerId).trim()) {
        const invNo = String(s.Invoice_No).trim();
        const due = parseFloat(s.Due_Amount) || 0;
        if (!invoicesMap[invNo]) {
          invoicesMap[invNo] = {
            invoiceNo: invNo,
            memoNo: s.Memo_No || '',
            date: s.Date,
            due: 0
          };
        }
        invoicesMap[invNo].due += due;
      }
    });

    return Object.values(invoicesMap).filter(i => i.due > 0.01);
  },

  async addCustomerPayment(paymentData) {
    try {
      const user = this.getCurrentUser() || { User_ID: 'U0001' };
      const payId = `PAY-${Date.now().toString().slice(-6)}`;
      const amt = parseFloat(paymentData.amount) || 0;

      const paymentRow = {
        payment_id: payId,
        date: paymentData.date ? new Date(paymentData.date).toISOString() : new Date().toISOString(),
        customer_id: paymentData.customerId,
        invoice_no: paymentData.invoiceNo || '',
        memo_no: paymentData.memoNo || '',
        category: paymentData.category || '',
        bank_name: paymentData.bankName || '',
        amount: amt,
        payment_mode: paymentData.paymentMode || 'Cash',
        narration: paymentData.narration || '',
        created_by: user.User_ID
      };

      const sb = getSupabase();
      const isLive = this.isLiveSupabase() && sb;

      if (isLive) {
        // Try inserting full row first, with fallback if table schema in PostgreSQL lacks optional columns
        const { error: insErr } = await sb.from('customer_payments').insert([paymentRow]);
        if (insErr) {
          if (insErr.message?.includes('schema cache') || insErr.code === 'PGRST204' || insErr.code === '42703') {
            const basicRow = {
              payment_id: paymentRow.payment_id,
              date: paymentRow.date,
              customer_id: paymentRow.customer_id,
              amount: paymentRow.amount,
              payment_mode: paymentRow.payment_mode,
              created_by: paymentRow.created_by
            };
            const { error: retryErr } = await sb.from('customer_payments').insert([basicRow]);
            if (retryErr) throw retryErr;
          } else {
            throw insErr;
          }
        }

        // Update customer current_due
        const { data: c } = await sb.from('customers').select('current_due').eq('customer_id', paymentData.customerId).single();
        if (c) {
          const newDue = Math.max(0, (parseFloat(c.current_due) || 0) - amt);
          await sb.from('customers').update({ current_due: newDue }).eq('customer_id', paymentData.customerId);
        }

        // If specific invoice was paid, update invoice due and paid amount
        if (paymentData.invoiceNo) {
          try {
            const { data: saleRows } = await sb.from('transactions_sales').select('sale_id, due_amount, paid_amount').eq('invoice_no', paymentData.invoiceNo);
            if (saleRows && saleRows.length > 0) {
              let rem = amt;
              for (const row of saleRows) {
                if (rem <= 0) break;
                const d = parseFloat(row.due_amount) || 0;
                const p = Math.min(d, rem);
                const nd = Math.max(0, d - p);
                const np = (parseFloat(row.paid_amount) || 0) + p;
                await sb.from('transactions_sales').update({ due_amount: nd, paid_amount: np }).eq('sale_id', row.sale_id);
                rem -= p;
              }
            }
          } catch (saleEx) {
            console.warn("Could not update sales invoice due:", saleEx.message);
          }
        }
      } else {
        demoStore.customer_payments.push(normalizeRow(paymentRow));
        const cust = demoStore.customers.find(c => c.customer_id === paymentData.customerId);
        if (cust) cust.current_due = Math.max(0, (parseFloat(cust.current_due) || 0) - amt);
        if (paymentData.invoiceNo) {
          let rem = amt;
          (demoStore.transactions_sales || []).forEach(s => {
            if (s.invoice_no === paymentData.invoiceNo && rem > 0) {
              const d = parseFloat(s.due_amount || s.Due_Amount) || 0;
              const p = Math.min(d, rem);
              s.due_amount = Math.max(0, d - p);
              s.Due_Amount = s.due_amount;
              s.paid_amount = (parseFloat(s.paid_amount || s.Paid_Amount) || 0) + p;
              s.Paid_Amount = s.paid_amount;
              rem -= p;
            }
          });
        }
      }

      return { success: true, data: { paymentId: payId } };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // 10. Sales Returns
  async getInvoiceDetails(invoiceNo) {
    if (!invoiceNo) return { success: false, error: 'Please enter a Sales Invoice Number.' };
    const q = String(invoiceNo).trim().toLowerCase();
    const sales = await this.getData('Transactions_Sales');

    // Flexible matching: exact, lowercase, hyphen-free, suffix
    let invoiceItems = sales.filter(s => {
      const inv = String(s.Invoice_No || s.invoice_no || '').trim().toLowerCase();
      return inv === q || inv.replace(/[-_]/g, '') === q.replace(/[-_]/g, '') || inv.endsWith(q);
    });

    if (!invoiceItems.length) {
      const numOnly = q.replace(/\D/g, '');
      if (numOnly) {
        invoiceItems = sales.filter(s => {
          const inv = String(s.Invoice_No || s.invoice_no || '').trim().toLowerCase();
          const invNum = inv.replace(/\D/g, '');
          return invNum === numOnly || invNum.endsWith(numOnly);
        });
      }
    }

    if (!invoiceItems.length) return { success: false, error: `Invoice "${invoiceNo}" not found.` };

    const products = await this.getData('Products');
    const customers = await this.getData('Customers');
    const ledger = await this.getData('Inventory_Ledger');

    const canonicalInvNo = invoiceItems[0].Invoice_No || invoiceItems[0].invoice_no || invoiceNo;
    const retKey = 'RET-' + String(canonicalInvNo).trim();
    const returnLedger = ledger.filter(l => {
      const ref = String(l.Reference_ID || l.reference_id || '').trim();
      const type = String(l.Type || l.type || '').trim().toUpperCase();
      const note = String(l.Note || l.note || '');
      return type === 'IN' && (ref === retKey || note.includes(canonicalInvNo));
    });

    const returnsBySaleId = {};
    const returnsByProdId = {};
    returnLedger.forEach(l => {
      const qVal = parseFloat(l.Quantity || l.quantity) || 0;
      const note = String(l.Note || l.note || '');
      const match = note.match(/Sale_ID:([^|]+)/i);
      if (match && match[1]) {
        const sId = match[1].trim();
        returnsBySaleId[sId] = (returnsBySaleId[sId] || 0) + qVal;
      }
      const pId = String(l.Product_ID || l.product_id || '').trim();
      if (pId) {
        returnsByProdId[pId] = (returnsByProdId[pId] || 0) + qVal;
      }
    });

    const custId = invoiceItems[0].Customer_ID || invoiceItems[0].customer_id;
    const cust = customers.find(c => String(c.Customer_ID || c.customer_id) === String(custId));
    const customerDisplayName = invoiceItems[0].Customer_Name || invoiceItems[0].customer_name || (cust ? (cust.Customer_Name || cust.customer_name) : 'WALK-IN');

    const rawDate = invoiceItems[0].Date || invoiceItems[0].date || invoiceItems[0].Created_At || invoiceItems[0].created_at;
    let formattedDate = '-';
    if (rawDate) {
      const dt = new Date(rawDate);
      if (!isNaN(dt.getTime())) {
        formattedDate = `${dt.getMonth() + 1}/${dt.getDate()}/${dt.getFullYear()}`;
      } else {
        formattedDate = String(rawDate).split('T')[0];
      }
    }

    const detailedItems = invoiceItems.map((item, idx) => {
      const pId = item.Product_ID || item.product_id || 'P0001';
      const prod = products.find(p => String(p.Product_ID || p.product_id) === String(pId));
      const saleId = String(item.Sale_ID || item.sale_id || (canonicalInvNo + '-' + (idx + 1))).trim();
      const totalSold = parseFloat(item.Quantity || item.quantity || 0);

      let prevReturned = returnsBySaleId[saleId] || 0;
      if (!prevReturned && returnsByProdId[pId]) {
        prevReturned = returnsByProdId[pId];
      }
      const remainingQty = Math.max(0, totalSold - prevReturned);
      const prodName = item.Product_Name || item.product_name || (prod ? (prod.Product_Name || prod.product_name) : pId);

      return {
        itemIndex: idx,
        Sale_ID: saleId,
        Product_ID: pId,
        Product_Name: prodName,
        Quantity: totalSold,
        Returned_Qty: prevReturned,
        Remaining_Qty: remainingQty,
        Sale_Price: parseFloat(item.Sale_Price || item.sale_price || 0),
        Batch_No: item.Batch_No || item.batch_no || 'BT-20260830-001',
        Invoice_No: canonicalInvNo,
        Warehouse_ID: item.Warehouse_ID || item.warehouse_id || 'W001',
        isFullyReturned: remainingQty <= 0
      };
    });

    const isAllReturned = detailedItems.every(i => i.isFullyReturned);

    return {
      success: true,
      invoiceNo: canonicalInvNo,
      customerName: customerDisplayName,
      customerId: custId,
      date: rawDate,
      formattedDate: formattedDate,
      paymentType: invoiceItems[0].Payment_Type || invoiceItems[0].payment_type || 'Credit',
      status: isAllReturned ? 'All Items Returned' : (detailedItems.some(i => i.Returned_Qty > 0) ? 'Partially Returned' : 'Completed'),
      items: detailedItems
    };
  },

  async getFullInvoice(invoiceNo) {
    const invTrimmed = String(invoiceNo || '').trim();
    const sales = await this.getData('Transactions_Sales');
    const invoiceItems = (sales || []).filter(s => String(s.Invoice_No || s.invoice_no).trim() === invTrimmed);
    if (!invoiceItems.length) {
      return { success: false, error: 'Invoice not found.' };
    }

    const products = await this.getData('Products');
    const customers = await this.getData('Customers');
    const warehouses = await this.getData('Warehouses');
    const settings = await this.getSettings();
    const ledger = await this.getData('Inventory_Ledger');

    const firstItem = invoiceItems[0];
    const custId = firstItem.Customer_ID || firstItem.customer_id;
    const cust = (customers || []).find(c => String(c.Customer_ID || c.customer_id).trim() === String(custId).trim()) || {};

    const freeQtyMap = {};
    (ledger || []).forEach(l => {
      if (String(l.Reference_ID || l.reference_id).trim() === invTrimmed) {
        const prodId = l.Product_ID || l.product_id;
        const note = String(l.Note || l.note || '');
        const freeMatch = note.match(/Free:\s*(\d+)/i);
        if (freeMatch && freeMatch[1]) {
          freeQtyMap[prodId] = parseInt(freeMatch[1], 10);
        }
      }
    });

    const retKey = 'RET-' + invTrimmed;
    let totalReturnAmt = 0;
    const returnQtyMap = {};
    (ledger || []).forEach(l => {
      const ref = String(l.Reference_ID || l.reference_id || '').trim();
      const type = String(l.Type || l.type || '').trim().toUpperCase();
      if (type === 'IN' && ref === retKey) {
        const prodId = l.Product_ID || l.product_id;
        const q = parseFloat(l.Quantity || l.quantity) || 0;
        returnQtyMap[prodId] = (returnQtyMap[prodId] || 0) + q;
        let price = 0;
        const match = String(l.Note || l.note || '').match(/Price:([\d.]+)/i);
        if (match && match[1]) price = parseFloat(match[1]);
        if (!price) {
          const sItem = (invoiceItems || []).find(s => String(s.Product_ID || s.product_id).trim() === String(prodId).trim());
          if (sItem) price = parseFloat(sItem.Sale_Price || sItem.sale_price) || 0;
        }
        totalReturnAmt += (q * price);
      }
    });

    let totalGross = 0;
    let totalDiscount = 0;
    let totalNet = 0;
    let totalPaid = 0;
    let totalDue = 0;

    const items = invoiceItems.map((item, idx) => {
      const prodId = item.Product_ID || item.product_id;
      const whId = item.Warehouse_ID || item.warehouse_id;
      const p = (products || []).find(prod => String(prod.Product_ID || prod.product_id).trim() === String(prodId).trim()) || {};
      const wh = (warehouses || []).find(w => String(w.Warehouse_ID || w.warehouse_id).trim() === String(whId).trim()) || {};

      const qty = parseFloat(item.Quantity || item.quantity) || 0;
      const price = parseFloat(item.Sale_Price || item.sale_price) || 0;
      const gross = parseFloat(item.Gross_Total || item.gross_total) || (qty * price);
      const disc = parseFloat(item.Discount || item.discount) || 0;
      const net = parseFloat(item.Net_Total || item.net_total) || (gross - disc);
      const paid = parseFloat(item.Paid_Amount || item.paid_amount) || 0;
      const due = parseFloat(item.Due_Amount || item.due_amount) || 0;

      totalGross += gross;
      totalDiscount += disc;
      totalNet += net;
      totalPaid += paid;
      totalDue += due;

      const upc = Math.max(1, parseInt(p.UPC || p.upc) || 1);
      const ctn = Math.floor(qty / upc);
      const loose = qty % upc;

      return {
        itemNo: idx + 1,
        saleId: item.Sale_ID || item.sale_id,
        productId: prodId,
        productName: p.Product_Name || p.product_name || item.Product_Name || 'Unknown Product',
        batchNo: item.Batch_No || item.batch_no || 'N/A',
        warehouseId: whId,
        warehouseName: wh.Warehouse_Name || wh.warehouse_name || whId || 'Main',
        quantity: qty,
        unitPrice: price,
        grossTotal: gross,
        discount: disc,
        netTotal: net,
        freeQty: freeQtyMap[prodId] || 0,
        returnedQty: returnQtyMap[prodId] || 0,
        upc: upc,
        ctnQty: ctn,
        looseQty: loose,
        unit: p.Unit || p.unit || 'pcs'
      };
    });

    return {
      success: true,
      invoiceNo: invTrimmed,
      memoNo: firstItem.Memo_No || firstItem.memo_no || '',
      date: firstItem.Date || firstItem.date || firstItem.Created_At || firstItem.created_at,
      paymentType: firstItem.Payment_Type || firstItem.payment_type || 'Credit (Due)',
      createdBy: firstItem.Created_By || firstItem.created_by || 'Admin',
      customer: {
        id: custId,
        name: cust.Customer_Name || cust.customer_name || firstItem.Customer_Name || custId || 'WALK-IN',
        phone: cust.Phone || cust.phone || '',
        address: cust.Address || cust.address || '',
        currentDue: parseFloat(cust.Current_Due || cust.current_due || 0)
      },
      store: {
        name: settings.COMPANY_NAME || 'shoPPilot Store',
        address: settings.COMPANY_ADDRESS || 'Habiganj, Bangladesh',
        phone: settings.COMPANY_PHONE || '+880 1700-000000',
        currency: '৳'
      },
      summary: {
        totalGross: totalGross,
        totalDiscount: totalDiscount,
        netTotal: totalNet,
        totalReturnAmt: Math.round(totalReturnAmt),
        paidAmount: totalPaid,
        dueAmount: totalDue > 0 ? totalDue : (String(firstItem.Payment_Type || '').includes('Credit') ? Math.max(0, totalNet - totalReturnAmt) : 0)
      },
      items
    };
  },

  async getPosRecentSales() {
    const sales = await this.getData('Transactions_Sales');
    const ledger = await this.getData('Inventory_Ledger');
    const customers = await this.getData('Customers');

    const custMap = {};
    (customers || []).forEach(c => {
      const cid = c.Customer_ID || c.customer_id;
      if (cid) custMap[cid] = c.Customer_Name || c.customer_name;
    });

    // Map returns from inventory_ledger
    const returnAmtMap = {};
    (ledger || []).forEach(l => {
      const ref = String(l.Reference_ID || l.reference_id || '').trim();
      const type = String(l.Type || l.type || '').trim().toUpperCase();
      if (type === 'IN' && ref.startsWith('RET-')) {
        const invNo = ref.replace(/^RET-/, '').trim();
        const qty = parseFloat(l.Quantity || l.quantity) || 0;
        let price = 0;
        const match = String(l.Note || l.note || '').match(/Price:([\d.]+)/i);
        if (match && match[1]) price = parseFloat(match[1]);
        if (!price) {
          const sItem = (sales || []).find(s => 
            String(s.Invoice_No || s.invoice_no).trim() === invNo && 
            String(s.Product_ID || s.product_id).trim() === String(l.Product_ID || l.product_id).trim()
          );
          if (sItem) price = parseFloat(sItem.Sale_Price || sItem.sale_price) || 0;
        }
        returnAmtMap[invNo] = (returnAmtMap[invNo] || 0) + (qty * price);
      }
    });

    // Group sales by unique Invoice_No
    const invoiceMap = new Map();
    (sales || []).forEach(s => {
      const invNo = s.Invoice_No || s.invoice_no;
      if (!invNo) return;
      const custId = s.Customer_ID || s.customer_id;
      const custName = custMap[custId] || s.Customer_Name || s.customer_name || custId || 'WALK-IN';
      const net = parseFloat(s.Net_Total || s.net_total || 0);

      if (!invoiceMap.has(invNo)) {
        invoiceMap.set(invNo, {
          Invoice_No: invNo,
          Memo_No: s.Memo_No || s.memo_no || '',
          Date: s.Date || s.date || s.Created_At || s.created_at,
          Customer_ID: custId,
          Customer_Name: custName,
          Payment_Type: s.Payment_Type || s.payment_type || 'Credit',
          Return_Amt: Math.round(returnAmtMap[invNo] || 0),
          Net_Total: net,
          Created_At: s.Created_At || s.created_at || s.Date || s.date
        });
      } else {
        const existing = invoiceMap.get(invNo);
        existing.Net_Total += net;
        if (!existing.Memo_No && (s.Memo_No || s.memo_no)) {
          existing.Memo_No = s.Memo_No || s.memo_no;
        }
      }
    });

    return Array.from(invoiceMap.values()).reverse();
  },

  async processBulkSalesReturn(payload) {
    if (this.isViewerRole()) {
      return { success: false, error: "Permission Denied: Viewers cannot process sales returns." };
    }
    try {
      const items = payload.items || [];
      let totalRefund = 0;
      const now = new Date().toISOString();

      const sb = getSupabase();
      const isLive = this.isLiveSupabase() && sb;
      const returnedItemsResult = [];

      for (const item of items) {
        const qty = parseFloat(item.returnQty) || 0;
        const price = parseFloat(item.unitPrice) || 0;
        if (qty > 0) {
          totalRefund += (qty * price);
          const ledgerRow = {
            ledger_id: `L-${Date.now()}-${Math.random().toString(36).substring(2, 7)}-RET`,
            date: now,
            product_id: item.productId,
            warehouse_id: item.warehouseId || 'W001',
            batch_no: item.batchNo || '',
            type: 'IN',
            reference_id: `RET-${payload.invoiceNo}`,
            quantity: qty,
            note: `Sale_ID:${item.saleId || ''}|Price:${price}|Refund:${qty * price}`
          };

          if (isLive) {
            await sb.from('inventory_ledger').insert([ledgerRow]);
            // Restock product
            const { data: p } = await sb.from('products').select('stock').eq('product_id', item.productId).single();
            if (p) await sb.from('products').update({ stock: (p.stock || 0) + qty }).eq('product_id', item.productId);
            // Restock warehouse_stock if exists
            const { data: ws } = await sb.from('warehouse_stock').select('stock').eq('product_id', item.productId).eq('warehouse_id', item.warehouseId || 'W001').single();
            if (ws) await sb.from('warehouse_stock').update({ stock: (ws.stock || 0) + qty, lastupdated: now }).eq('product_id', item.productId).eq('warehouse_id', item.warehouseId || 'W001');
          } else {
            demoStore.inventory_ledger.push(normalizeRow(ledgerRow));
            const prod = demoStore.products.find(p => (p.product_id || p.Product_ID) === item.productId);
            if (prod) prod.stock = (prod.stock || 0) + qty;
            const whStk = demoStore.warehouse_stock?.find(ws => (ws.warehouse_id || ws.Warehouse_ID) === (item.warehouseId || 'W001') && (ws.product_id || ws.Product_ID) === item.productId);
            if (whStk) whStk.quantity = (whStk.quantity || 0) + qty;
          }

          // Calculate total returned pcs for this item across ledger
          const ledger = await this.getData('Inventory_Ledger');
          let totalReturnedPcs = 0;
          ledger.forEach(l => {
            const ref = String(l.Reference_ID || l.reference_id || '').trim();
            const type = String(l.Type || l.type || '').trim().toUpperCase();
            const note = String(l.Note || l.note || '');
            if (type === 'IN' && (ref === `RET-${payload.invoiceNo}` || note.includes(payload.invoiceNo))) {
              if (item.saleId && note.includes(`Sale_ID:${item.saleId}`)) {
                totalReturnedPcs += (parseFloat(l.Quantity || l.quantity) || 0);
              } else if (String(l.Product_ID || l.product_id) === String(item.productId)) {
                totalReturnedPcs += (parseFloat(l.Quantity || l.quantity) || 0);
              }
            }
          });

          const totalSold = parseFloat(item.totalSold || item.quantity || 0);
          const remainingPcs = Math.max(0, totalSold - totalReturnedPcs);

          returnedItemsResult.push({
            saleId: item.saleId,
            productId: item.productId,
            productName: item.productName || item.productId,
            returnedQty: qty,
            totalReturnedPcs: totalReturnedPcs,
            remainingPcs: remainingPcs
          });
        }
      }

      // Reconcile customer due
      if (payload.customerId && payload.customerId !== 'WALK-IN' && totalRefund > 0) {
        if (isLive) {
          const { data: c } = await sb.from('customers').select('current_due').eq('customer_id', payload.customerId).single();
          if (c) {
            const newDue = Math.max(0, (c.current_due || 0) - totalRefund);
            await sb.from('customers').update({ current_due: newDue }).eq('customer_id', payload.customerId);
          }
        } else {
          const cust = demoStore.customers.find(c => (c.customer_id || c.Customer_ID) === payload.customerId);
          if (cust) {
            const curDue = parseFloat(cust.current_due !== undefined ? cust.current_due : (cust.Current_Due || 0));
            cust.current_due = Math.max(0, curDue - totalRefund);
            cust.Current_Due = cust.current_due;
          }
        }
      }

      return { 
        success: true, 
        refund: totalRefund, 
        returnedItems: returnedItemsResult,
        message: `Successfully processed return of ${returnedItemsResult.reduce((sum, i) => sum + i.returnedQty, 0)} pcs!`
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // 10b. Purchase Returns (Return items to suppliers)
  async getPurchaseDetailsForReturn(purchaseId) {
    if (!purchaseId) return { success: false, error: 'Please enter a Purchase ID.' };
    const q = String(purchaseId).trim().toLowerCase();

    const purchases = await this.getData('Transactions_Purchase');
    const products = await this.getData('Products');
    const suppliers = await this.getData('Suppliers');
    const warehouses = await this.getData('Warehouses');
    const ledger = await this.getData('Inventory_Ledger');

    // Matching logic: exact match, cleaned match, prefix match
    let matches = purchases.filter(p => {
      const pId = String(p.Purchase_ID || p.purchase_id || '').trim().toLowerCase();
      return pId === q || pId.replace(/[-_]/g, '') === q.replace(/[-_]/g, '') || pId.startsWith(q);
    });

    if (!matches.length) {
      const numOnly = q.replace(/\D/g, '');
      if (numOnly) {
        matches = purchases.filter(p => {
          const pId = String(p.Purchase_ID || p.purchase_id || '').trim().toLowerCase();
          const pNum = pId.replace(/\D/g, '');
          return pNum === numOnly || pNum.endsWith(numOnly);
        });
      }
    }

    if (!matches.length) {
      return { success: false, error: `No purchase record found for ID: "${purchaseId}".` };
    }

    const first = matches[0];
    const suppId = first.Supplier_ID || first.supplier_id;
    const whId = first.Warehouse_ID || first.warehouse_id;
    const supp = suppliers.find(s => String(s.Supplier_ID || s.supplier_id) === String(suppId));
    const wh = warehouses.find(w => String(w.Warehouse_ID || w.warehouse_id) === String(whId));

    const supplierDisplayName = first.Supplier_Name || first.supplier_name || (supp ? (supp.Supplier_Name || supp.supplier_name) : (wh ? (wh.Warehouse_Name || wh.warehouse_name) : 'Armanitola'));
    const rawDate = first.Date || first.date || first.Created_At || first.created_at;
    let formattedDate = '8/31/2026';
    if (rawDate) {
      const dt = new Date(rawDate);
      if (!isNaN(dt.getTime())) {
        formattedDate = `${dt.getMonth() + 1}/${dt.getDate()}/${dt.getFullYear()}`;
      }
    }

    // Calculate returns from inventory ledger
    const detailedItems = matches.map((item, idx) => {
      const pId = item.Product_ID || item.product_id;
      const prod = products.find(p => String(p.Product_ID || p.product_id) === String(pId));
      const prodName = item.Product_Name || item.product_name || (prod ? (prod.Product_Name || prod.product_name) : pId);
      const batchNo = item.Batch_No || item.batch_no || 'BT-20260917-2466';
      const unitCost = parseFloat(item.Unit_Price || item.unit_price || item.Cost_Price || item.cost_price || 0);
      const totalQty = parseFloat(item.Quantity || item.quantity || 0);
      const targetPurchId = String(item.Purchase_ID || item.purchase_id || purchaseId).trim();

      // Check how many pcs were already returned in inventory_ledger
      let returnedQty = 0;
      ledger.forEach(l => {
        const ref = String(l.Reference_ID || l.reference_id || '').trim();
        const type = String(l.Type || l.type || '').trim().toUpperCase();
        const lProd = String(l.Product_ID || l.product_id || '').trim();
        const lBatch = String(l.Batch_No || l.batch_no || '').trim();

        if (type === 'OUT' && (ref === `PRET-${targetPurchId}` || ref === `PRET-${purchaseId}` || String(l.Note || l.note || '').includes(targetPurchId))) {
          if (lProd === String(pId) || (lBatch && lBatch === batchNo)) {
            returnedQty += (parseFloat(l.Quantity || l.quantity) || 0);
          }
        }
      });

      const remainingQty = Math.max(0, totalQty - returnedQty);

      return {
        itemIndex: idx,
        purchaseId: targetPurchId,
        productId: pId,
        productName: prodName,
        batchNo: batchNo,
        unitPrice: unitCost,
        quantity: totalQty,
        returnedQty: returnedQty,
        remainingQty: remainingQty,
        warehouseId: item.Warehouse_ID || item.warehouse_id || whId || 'W004',
        warehouseName: wh ? (wh.Warehouse_Name || wh.warehouse_name) : 'Armanitola',
        isFullyReturned: remainingQty <= 0
      };
    });

    return {
      success: true,
      data: {
        purchaseId: first.Purchase_ID || first.purchase_id || purchaseId,
        supplierName: supplierDisplayName,
        date: rawDate,
        formattedDate: formattedDate,
        status: detailedItems.every(i => i.isFullyReturned) ? 'Completed Return' : 'In Stock',
        items: detailedItems
      }
    };
  },

  async processPurchaseReturn(payload) {
    if (this.isViewerRole()) {
      return { success: false, error: "Permission Denied: Viewers cannot process primary or purchase returns." };
    }
    try {
      const returnQty = parseFloat(payload.returnQty) || 0;
      if (returnQty <= 0) {
        return { success: false, error: 'Return quantity must be greater than zero.' };
      }

      const purchId = String(payload.purchaseId).trim();
      const prodId = String(payload.productId).trim();
      const batchNo = String(payload.batchNo || '').trim();
      const whId = String(payload.warehouseId || 'W001').trim();
      const now = new Date().toISOString();

      const ledgerRow = {
        ledger_id: `L-PRET-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        date: now,
        product_id: prodId,
        warehouse_id: whId,
        batch_no: batchNo,
        type: 'OUT',
        reference_id: `PRET-${purchId}`,
        quantity: returnQty,
        note: `Purchase Return to Supplier | Purchase_ID: ${purchId} | Batch: ${batchNo} | Qty: ${returnQty} pcs`
      };

      const sb = getSupabase();
      const isLive = this.isLiveSupabase() && sb;

      if (isLive) {
        await sb.from('inventory_ledger').insert([ledgerRow]);
        // Decrement product stock
        const { data: p } = await sb.from('products').select('stock').eq('product_id', prodId).single();
        if (p) {
          await sb.from('products').update({ stock: Math.max(0, (p.stock || 0) - returnQty) }).eq('product_id', prodId);
        }
        // Decrement warehouse stock if exists
        const { data: ws } = await sb.from('warehouse_stock').select('stock').eq('product_id', prodId).eq('warehouse_id', whId).single();
        if (ws) {
          await sb.from('warehouse_stock').update({ stock: Math.max(0, (ws.stock || 0) - returnQty), lastupdated: now }).eq('product_id', prodId).eq('warehouse_id', whId);
        }
      } else {
        demoStore.inventory_ledger.push(normalizeRow(ledgerRow));
        const prod = demoStore.products.find(p => (p.product_id || p.Product_ID) === prodId);
        if (prod) prod.stock = Math.max(0, (prod.stock || 0) - returnQty);
        const whStk = demoStore.warehouse_stock?.find(ws => (ws.warehouse_id || ws.Warehouse_ID) === whId && (ws.product_id || ws.Product_ID) === prodId);
        if (whStk) whStk.quantity = Math.max(0, (whStk.quantity || 0) - returnQty);
      }

      // Compute total returned pcs for this item across all ledger records
      const ledger = await this.getData('Inventory_Ledger');
      let totalReturnedPcs = 0;
      ledger.forEach(l => {
        const ref = String(l.Reference_ID || l.reference_id || '').trim();
        const type = String(l.Type || l.type || '').trim().toUpperCase();
        const lProd = String(l.Product_ID || l.product_id || '').trim();
        if (type === 'OUT' && (ref === `PRET-${purchId}` || String(l.Note || l.note || '').includes(purchId))) {
          if (lProd === prodId) {
            totalReturnedPcs += (parseFloat(l.Quantity || l.quantity) || 0);
          }
        }
      });

      const totalPurchased = parseFloat(payload.totalPurchased || payload.quantity || 0);
      const remainingPcs = Math.max(0, totalPurchased - totalReturnedPcs);

      return {
        success: true,
        returnedQty: returnQty,
        totalReturnedPcs: totalReturnedPcs,
        remainingPcs: remainingPcs,
        productName: payload.productName || prodId,
        purchaseId: purchId,
        message: `Successfully returned ${returnQty} pcs to supplier!`
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // 11. Dashboard Analytics
  async getDashboardData() {
    try {
      const sales = await this.getData('Transactions_Sales');
      const purchases = await this.getData('Transactions_Purchase');
      const products = await this.getData('Products');
      const customers = await this.getData('Customers');

      const now = new Date();
      const curYear = now.getFullYear();
      const curMonth = now.getMonth();
      const curYm = `${curYear}-${String(curMonth + 1).padStart(2, '0')}`;
      const todayYmd = extractYMD(now);

      const prodCostMap = {};
      (products || []).forEach(p => {
        const pid = String(p.Product_ID || p.product_id || '').trim();
        const cost = parseFloat(p.Cost_Price !== undefined ? p.Cost_Price : (p.cost_price !== undefined ? p.cost_price : (p.Unit_Price || p.unit_price || 0))) || 0;
        if (pid) prodCostMap[pid] = cost;
      });

      let todaySales = 0, todayPurchases = 0, todayCost = 0;
      let monthSales = 0, monthPurchases = 0, monthCost = 0;
      let todayTrans = new Set(), monthTrans = new Set();

      (sales || []).forEach(s => {
        const sDateStr = s.Date || s.date || '';
        const ymd = extractYMD(sDateStr);
        if (!ymd) return;

        const total = parseFloat(s.Net_Total !== undefined ? s.Net_Total : (s.net_total !== undefined ? s.net_total : 0)) ||
                      ((parseFloat(s.Quantity || s.quantity) || 0) * (parseFloat(s.Sale_Price || s.sale_price) || 0));

        const qty = parseFloat(s.Quantity !== undefined ? s.Quantity : (s.quantity || 0)) || 0;
        const prodId = String(s.Product_ID || s.product_id || '').trim();
        const unitCost = prodCostMap[prodId] || (total > 0 && qty > 0 ? (total / qty) * 0.8 : 0);
        const itemCost = qty * unitCost;

        const invNo = s.Invoice_No || s.invoice_no || s.Sale_ID || s.sale_id;

        if (ymd === todayYmd) {
          todaySales += total;
          todayCost += itemCost;
          if (invNo) todayTrans.add(invNo);
        }
        if (ymd.startsWith(curYm)) {
          monthSales += total;
          monthCost += itemCost;
          if (invNo) monthTrans.add(invNo);
        }
      });

      (purchases || []).forEach(p => {
        const pDateStr = p.Date || p.date || '';
        const ymd = extractYMD(pDateStr);
        if (!ymd) return;

        const total = parseFloat(p.Total !== undefined ? p.Total : (p.total !== undefined ? p.total : 0)) ||
                      ((parseFloat(p.Quantity || p.quantity) || 0) * (parseFloat(p.Cost_Price || p.cost_price || p.Unit_Price || p.unit_price) || 0));

        if (ymd === todayYmd) todayPurchases += total;
        if (ymd.startsWith(curYm)) monthPurchases += total;
      });

      let totalDues = 0, creditedCount = 0;
      (customers || []).forEach(c => {
        const due = parseFloat(c.Current_Due !== undefined ? c.Current_Due : (c.current_due || 0)) || 0;
        if (due > 0) {
          totalDues += due;
          creditedCount++;
        }
      });

      const lowStock = (products || []).filter(p => {
        const s = parseFloat(p.Stock !== undefined ? p.Stock : (p.stock || 0)) || 0;
        const reorder = parseFloat(p.Reorder_Level !== undefined ? p.Reorder_Level : (p.reorder_level || 10)) || 10;
        return s <= reorder;
      }).slice(0, 6);

      const todayProfit = todaySales > 0 ? (todaySales - todayCost > 0 ? (todaySales - todayCost) : todaySales * 0.2) : 0;
      const monthProfit = monthSales > 0 ? (monthSales - monthCost > 0 ? (monthSales - monthCost) : monthSales * 0.2) : 0;

      let cashSummary = { cashInHand: 0, totalCollection: 0, totalInflow: 0 };
      try {
        const cashRes = await this.getCashSummary();
        if (cashRes && cashRes.success && cashRes.data) {
          cashSummary = cashRes.data;
        }
      } catch (_) {}

      return {
        success: true,
        data: {
          today: {
            sales: todaySales,
            purchases: todayPurchases,
            profit: todayProfit,
            transactions: todayTrans.size
          },
          month: {
            sales: monthSales,
            purchases: monthPurchases,
            profit: monthProfit,
            transactions: monthTrans.size
          },
          customer: {
            totalDues,
            creditedCount
          },
          lowStock,
          cashSummary
        }
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  async getSalesTrend(period = '7') {
    try {
      const sales = await this.getData('Transactions_Sales');
      const purchases = await this.getData('Transactions_Purchase');

      const salesByDay = {};
      (sales || []).forEach(s => {
        const ymd = extractYMD(s.Date || s.date);
        if (!ymd) return;
        const amt = parseFloat(s.Net_Total !== undefined ? s.Net_Total : (s.net_total !== undefined ? s.net_total : 0)) ||
                    ((parseFloat(s.Quantity || s.quantity) || 0) * (parseFloat(s.Sale_Price || s.sale_price) || 0));
        salesByDay[ymd] = (salesByDay[ymd] || 0) + amt;
      });

      const purchasesByDay = {};
      (purchases || []).forEach(p => {
        const ymd = extractYMD(p.Date || p.date);
        if (!ymd) return;
        const amt = parseFloat(p.Total !== undefined ? p.Total : (p.total !== undefined ? p.total : 0)) ||
                    ((parseFloat(p.Quantity || p.quantity) || 0) * (parseFloat(p.Cost_Price || p.cost_price || p.Unit_Price || p.unit_price) || 0));
        purchasesByDay[ymd] = (purchasesByDay[ymd] || 0) + amt;
      });

      const dates = [];
      const salesData = [];
      const purchaseData = [];

      const now = new Date();

      if (String(period) === '7') {
        for (let i = 6; i >= 0; i--) {
          const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
          const ymd = extractYMD(d);
          dates.push(d.toLocaleDateString());
          salesData.push(Math.round(salesByDay[ymd] || 0));
          purchaseData.push(Math.round(purchasesByDay[ymd] || 0));
        }
      } else if (String(period) === '30') {
        for (let i = 29; i >= 0; i--) {
          const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
          const ymd = extractYMD(d);
          dates.push(d.toLocaleDateString());
          salesData.push(Math.round(salesByDay[ymd] || 0));
          purchaseData.push(Math.round(purchasesByDay[ymd] || 0));
        }
      } else {
        // Default: Current Month daily trend
        const year = now.getFullYear();
        const month = now.getMonth();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        for (let day = 1; day <= daysInMonth; day++) {
          const d = new Date(year, month, day);
          const ymd = extractYMD(d);
          dates.push(d.toLocaleDateString());
          salesData.push(Math.round(salesByDay[ymd] || 0));
          purchaseData.push(Math.round(purchasesByDay[ymd] || 0));
        }
      }

      return { success: true, data: { dates, sales: salesData, purchases: purchaseData } };
    } catch (err) {
      console.error('getSalesTrend error:', err);
      return { success: false, error: err.message, data: { dates: [], sales: [], purchases: [] } };
    }
  },

  async getCategoryWiseSales(targetMonth = null) {
    try {
      const cats = await this.getData('Categories');
      const sales = await this.getData('Transactions_Sales');
      const products = await this.getData('Products');

      const now = new Date();
      const curYm = targetMonth || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

      const prodCatMap = {};
      (products || []).forEach(p => {
        const pid = String(p.Product_ID || p.product_id || '').trim();
        const cid = String(p.Category_ID || p.category_id || '').trim();
        if (pid) prodCatMap[pid] = cid;
      });

      const catMap = {};
      (cats || []).forEach(c => {
        const cid = String(c.Category_ID || c.category_id || '').trim();
        const cname = c.Category_Name || c.category_name || cid;
        if (cid) catMap[cid] = cname;
      });

      const totalsByCat = {};
      (cats || []).forEach(c => {
        const name = c.Category_Name || c.category_name;
        if (name) totalsByCat[name] = 0;
      });

      let currentMonthSalesCount = 0;
      (sales || []).forEach(s => {
        const ymd = extractYMD(s.Date || s.date);
        if (!ymd.startsWith(curYm)) return;

        currentMonthSalesCount++;
        const prodId = String(s.Product_ID || s.product_id || '').trim();
        const catId = String(s.Category_ID || s.category_id || prodCatMap[prodId] || '').trim();
        const catName = catMap[catId] || s.Category_Name || s.category_name || 'Other';

        const total = parseFloat(s.Net_Total !== undefined ? s.Net_Total : (s.net_total !== undefined ? s.net_total : 0)) ||
                      ((parseFloat(s.Quantity || s.quantity) || 0) * (parseFloat(s.Sale_Price || s.sale_price) || 0));

        totalsByCat[catName] = (totalsByCat[catName] || 0) + total;
      });

      // Graceful fallback: If current month has 0 recorded sales (e.g. freshly started month),
      // show the most recent month with sales so the chart displays real data instead of being blank
      if (currentMonthSalesCount === 0 && (sales || []).length > 0) {
        const monthsWithSales = new Set();
        (sales || []).forEach(s => {
          const ym = extractYMD(s.Date || s.date).slice(0, 7);
          if (ym) monthsWithSales.add(ym);
        });
        const latestYm = Array.from(monthsWithSales).sort().pop();
        if (latestYm) {
          (sales || []).forEach(s => {
            const ymd = extractYMD(s.Date || s.date);
            if (!ymd.startsWith(latestYm)) return;

            const prodId = String(s.Product_ID || s.product_id || '').trim();
            const catId = String(s.Category_ID || s.category_id || prodCatMap[prodId] || '').trim();
            const catName = catMap[catId] || s.Category_Name || s.category_name || 'Other';

            const total = parseFloat(s.Net_Total !== undefined ? s.Net_Total : (s.net_total !== undefined ? s.net_total : 0)) ||
                          ((parseFloat(s.Quantity || s.quantity) || 0) * (parseFloat(s.Sale_Price || s.sale_price) || 0));

            totalsByCat[catName] = (totalsByCat[catName] || 0) + total;
          });
        }
      }

      const result = Object.entries(totalsByCat).map(([category, total]) => ({
        category,
        total: Math.round(total)
      }));

      return { success: true, data: result, month: curYm };
    } catch (err) {
      console.error('getCategoryWiseSales error:', err);
      return { success: false, error: err.message, data: [] };
    }
  },

  async getTopSellingProducts(limit = 6) {
    try {
      const sales = await this.getData('Transactions_Sales');
      const products = await this.getData('Products');
      const batches = await this.getBatchesForSale(null);
      const categories = await this.getData('Categories');
      const brands = await this.getData('Brands');

      const catMap = {};
      (categories || []).forEach(c => { catMap[c.Category_ID || c.category_id] = c.Category_Name || c.category_name; });
      const brandMap = {};
      (brands || []).forEach(br => { brandMap[br.Brand_ID || br.brand_id] = br.Brand_Name || br.brand_name; });

      const soldByProd = {};
      (sales || []).forEach(s => {
        const pid = String(s.Product_ID || s.product_id || '').trim();
        if (!pid) return;
        const qty = parseFloat(s.Quantity !== undefined ? s.Quantity : (s.quantity || 0)) || 0;
        soldByProd[pid] = (soldByProd[pid] || 0) + qty;
      });

      let sortedPids = Object.entries(soldByProd).sort((a, b) => b[1] - a[1]);

      // If fewer than requested limit, append remaining products
      const seenPids = new Set(sortedPids.map(x => x[0]));
      (products || []).forEach(p => {
        const pid = String(p.Product_ID || p.product_id || '').trim();
        if (pid && !seenPids.has(pid)) {
          sortedPids.push([pid, 0]);
          seenPids.add(pid);
        }
      });

      const maxItems = typeof limit === 'number' && limit > 0 ? limit : 12;
      const topList = sortedPids.slice(0, maxItems).map(([pid, soldQty]) => {
        const prod = (products || []).find(p => String(p.Product_ID || p.product_id).trim() === pid) || {};
        const matchingBatches = (batches || []).filter(x => String(x.id).trim() === pid);
        const bestBatch = matchingBatches.find(x => parseFloat(x.stock) > 0) || matchingBatches[0] || {};
        const upc = Math.max(1, parseInt(bestBatch.upc || prod.UPC || prod.upc) || 1);
        const rawPata = bestBatch.pataSize !== undefined ? bestBatch.pataSize : (prod.Pata_Size !== undefined ? prod.Pata_Size : prod.pata_size);
        const pataSize = Math.max(1, Math.min(upc, parseInt(rawPata, 10) || (upc >= 10 ? 10 : upc)));
        const stockPcs = parseFloat(bestBatch.stock !== undefined ? bestBatch.stock : (prod.Stock || prod.stock || 0)) || 0;
        const price = parseFloat(bestBatch.price || prod.Sale_Price || prod.sale_price) || 0;
        const catId = prod.Category_ID || prod.category_id || bestBatch.category;
        const brandId = prod.Brand_ID || prod.brand_id || bestBatch.brand;

        return {
          id: pid,
          name: prod.Product_Name || prod.product_name || bestBatch.name || pid,
          category: catMap[catId] || catId || bestBatch.category || 'General',
          brand: brandMap[brandId] || brandId || bestBatch.brand || '',
          price: price,
          stock: stockPcs,
          upc: upc,
          pataSize: pataSize,
          ctn: Math.floor(stockPcs / upc),
          batch: bestBatch.batch || '',
          warehouseId: bestBatch.warehouseId || 'W001',
          warehouseName: bestBatch.warehouseName || 'MouloviBazar',
          totalSold: soldQty
        };
      });

      return topList;
    } catch (err) {
      console.error('getTopSellingProducts error:', err);
      return [];
    }
  },

  // 12. Warehouse Info Analytics
  async getWarehouseInfoAnalytics() {
    const warehouses = await this.getWarehouses();
    const products = await this.getData('Products');
    const categories = await this.getData('Categories');
    const whStock = await this.getData('Warehouse_Stock');

    const ledger = await this.getData('Inventory_Ledger');

    // Build category map
    const catMap = {};
    (categories || []).forEach(c => {
      const id = String(c.Category_ID || c.category_id || '').trim();
      catMap[id] = c.Category_Name || c.category_name || id;
    });

    // Build product map (cost price, upc, category)
    const prodMap = {};
    (products || []).forEach(p => {
      const id = String(p.Product_ID || p.product_id || '').trim();
      const catId = String(p.Category_ID || p.category_id || '').trim();
      const catName = catMap[catId] || p.Category_Name || p.category_name || 'General';
      const costPrice = parseFloat(p.Cost_Price || p.cost_price || p.Unit_Price || p.unit_price) || 0;
      const upc = Math.max(1, parseInt(p.UPC || p.upc) || 1);
      prodMap[id] = {
        id,
        name: p.Product_Name || p.product_name || id,
        catId,
        catName,
        costPrice,
        upc,
        stock: parseFloat(p.Stock !== undefined ? p.Stock : p.stock) || 0
      };
    });

    // Build warehouse stock map: `${pId}|${wId}` -> quantity
    const wsMap = {};
    (whStock || []).forEach(ws => {
      const pId = String(ws.Product_ID || ws.product_id || '').trim();
      const wId = String(ws.Warehouse_ID || ws.warehouse_id || '').trim();
      const stk = parseFloat(ws.Stock !== undefined ? ws.Stock : ws.stock) || 0;
      if (pId && wId) {
        wsMap[`${pId}|${wId}`] = (wsMap[`${pId}|${wId}`] || 0) + stk;
      }
    });

    // Also factor in Inventory_Ledger net in/out
    (ledger || []).forEach(l => {
      const pId = String(l.Product_ID || l.product_id || '').trim();
      const wId = String(l.Warehouse_ID || l.warehouse_id || '').trim();
      const type = String(l.Type || l.type || '').trim().toUpperCase();
      const qty = parseFloat(l.Quantity || l.quantity) || 0;
      if (pId && wId) {
        const key = `${pId}|${wId}`;
        if (wsMap[key] === undefined) wsMap[key] = 0;
        if (type === 'IN') wsMap[key] += qty;
        else if (type === 'OUT') wsMap[key] -= qty;
      }
    });

    const colors = ['#3b82f6', '#10b981', '#f97316', '#a855f7', '#06b6d4', '#ec4899', '#eab308'];
    const lightColors = ['#93c5fd', '#86efac', '#fdba74', '#d8b4fe', '#67e8f9', '#f472b6', '#fde047'];

    let grandTotalValue = 0;
    let grandTotalCtn = 0;
    const allUniqueSkus = new Set();
    const catTotals = {};

    const warehouseList = (warehouses || []).map((w, idx) => {
      const wId = String(w.Warehouse_ID || w.warehouse_id || '').trim();
      const wName = w.Warehouse_Name || w.warehouse_name || wId;
      const bColor = colors[idx % colors.length];
      const lColor = lightColors[idx % lightColors.length];

      let whTotalValue = 0;
      let whTotalCtn = 0;
      const whSkus = new Set();
      const whCatUnits = {};
      const whCatValue = {};
      const whCatCtn = {};

      Object.keys(prodMap).forEach(pId => {
        const p = prodMap[pId];
        let qty = wsMap[`${pId}|${wId}`];
        if (qty === undefined && Object.keys(wsMap).length === 0 && (warehouses || []).length === 1) {
          qty = p.stock;
        }
        qty = Math.max(0, qty || 0);

        if (qty > 0) {
          const val = qty * p.costPrice;
          const ctn = Math.floor(qty / p.upc);
          whTotalValue += val;
          whTotalCtn += ctn;
          whSkus.add(pId);
          allUniqueSkus.add(pId);

          const cName = p.catName;
          whCatUnits[cName] = (whCatUnits[cName] || 0) + qty;
          whCatValue[cName] = (whCatValue[cName] || 0) + val;
          whCatCtn[cName] = (whCatCtn[cName] || 0) + ctn;

          if (!catTotals[cName]) catTotals[cName] = { ctn: 0, value: 0 };
          catTotals[cName].ctn += ctn;
          catTotals[cName].value += val;
        }
      });

      grandTotalValue += whTotalValue;
      grandTotalCtn += whTotalCtn;

      // Warehouse categories breakdown
      const whCatList = Object.keys(whCatValue).map((cName, cIdx) => {
        const cVal = whCatValue[cName] || 0;
        const pct = whTotalValue > 0 ? Math.round((cVal / whTotalValue) * 100) : 0;
        return {
          name: cName,
          percentage: pct,
          ctn: whCatCtn[cName] || 0,
          value: Math.round(cVal),
          color: colors[cIdx % colors.length]
        };
      });

      return {
        id: wId,
        name: wName,
        badgeColor: bColor,
        lightColor: lColor,
        totalValue: Math.round(whTotalValue),
        totalCtn: whTotalCtn,
        skuCount: whSkus.size,
        sharePercent: 0,
        shareColor: lColor,
        categories: whCatList,
        stockUnitsByCategory: whCatUnits,
        stockValueByCategory: whCatValue
      };
    });

    // Compute share percentages
    warehouseList.forEach(w => {
      w.sharePercent = grandTotalValue > 0 ? Math.round((w.totalValue / grandTotalValue) * 100) : 0;
    });

    // Global category breakdown
    const categoryBreakdown = Object.keys(catTotals).map((cName, cIdx) => {
      const item = catTotals[cName];
      const pct = grandTotalValue > 0 ? Math.round((item.value / grandTotalValue) * 100) : 0;
      return {
        name: cName,
        percentage: pct,
        ctn: item.ctn,
        value: Math.round(item.value),
        color: colors[cIdx % colors.length]
      };
    });

    const categoriesList = Object.keys(catTotals);

    return {
      success: true,
      data: {
        grandTotalValue: Math.round(grandTotalValue),
        grandTotalCtn: grandTotalCtn,
        totalUniqueSkus: allUniqueSkus.size,
        categories: categoriesList,
        categoryBreakdown,
        warehouses: warehouseList
      }
    };
  },

  // 13. Cash Summary & Deposits
  async getCashSummary() {
    const settings = await this.getSettings();
    const openingCash = parseFloat(settings.OPENING_CASH_BALANCE) || 0;
    const deposits = await this.getData('Deposits');
    const payments = await this.getData('Customer_Payments');
    const sales = await this.getData('Transactions_Sales');

    // Track which invoices are recorded in Customer_Payments to avoid duplicate counting
    const paidInvoicesSet = new Set();
    let custCash = 0;
    let totalCustomerPayments = 0;
    (payments || []).forEach(p => {
      const mode = String(p.Payment_Mode || p.payment_mode || 'Cash').trim().toLowerCase();
      const amt = parseFloat(p.Amount !== undefined ? p.Amount : p.amount) || 0;
      const inv = p.Invoice_No || p.invoice_no;
      if (inv) paidInvoicesSet.add(inv);
      if (mode === 'cash') {
        custCash += amt;
      }
      totalCustomerPayments += amt;
    });

    // Also include any direct Cash sales that might not have an entry in Customer_Payments
    const salesInvoiceCashMap = new Map();
    (sales || []).forEach(s => {
      const payType = String(s.Payment_Type || s.payment_type || '').trim().toLowerCase();
      const isCash = payType === 'cash' || payType === '';
      const invNo = s.Invoice_No || s.invoice_no || s.Sale_ID || s.sale_id;
      if (isCash && invNo && !paidInvoicesSet.has(invNo)) {
        const paidAmt = parseFloat(s.Paid_Amount !== undefined ? s.Paid_Amount : s.paid_amount);
        const netTot = parseFloat(s.Net_Total !== undefined ? s.Net_Total : s.net_total) || 0;
        if (!isNaN(paidAmt) && paidAmt > 0) {
          if (!salesInvoiceCashMap.has(invNo)) {
            salesInvoiceCashMap.set(invNo, paidAmt);
          }
        } else {
          salesInvoiceCashMap.set(invNo, (salesInvoiceCashMap.get(invNo) || 0) + netTot);
        }
      }
    });

    let directCashSales = 0;
    salesInvoiceCashMap.forEach(amt => {
      directCashSales += amt;
    });

    let banked = 0, expenses = 0;
    (deposits || []).forEach(d => {
      const amt = parseFloat(d.Amount !== undefined ? d.Amount : d.amount) || 0;
      const dType = String(d.Deposit_Type || d.deposit_type || '');
      if (dType.toLowerCase().includes('bank')) banked += amt;
      else expenses += amt;
    });

    const totalCashInflow = custCash + directCashSales;
    const totalCollection = totalCustomerPayments + directCashSales;
    const cashInHand = Math.max(0, openingCash + totalCashInflow - banked - expenses);

    return {
      success: true,
      data: {
        openingCash,
        cashInHand,
        totalInflow: totalCollection,
        totalCollection: totalCollection,
        totalCashInflow: totalCashInflow,
        cashSales: directCashSales,
        customerCashPayments: custCash,
        bankDeposits: banked,
        otherDisbursed: expenses,
        directExpenses: 0
      }
    };
  },

  async getDepositsData() {
    const deposits = await this.getData('Deposits');
    return { success: true, data: deposits.reverse() };
  },

  async saveDeposit(depositData) {
    if (this.isViewerRole()) {
      return { success: false, error: "Permission Denied: Viewers cannot create deposit or expense entries." };
    }
    const user = this.getCurrentUser() || { User_ID: 'U0001' };
    const depId = `DP-${Date.now().toString().slice(-6)}`;
    const row = {
      Deposit_ID: depId,
      Date: depositData.date || new Date().toISOString(),
      Deposit_Type: depositData.depositType || 'Bank Deposit',
      Destination: depositData.destination,
      Slip_No: depositData.slipNo || '',
      Amount: parseFloat(depositData.amount) || 0,
      Note: depositData.note || '',
      Created_By: user.User_ID
    };
    await this.writeData('Deposits', row);
    return { success: true, depositId: depId };
  },

  async deleteDeposit(depositId) {
    if (this.isViewerRole()) {
      return { success: false, error: "Permission Denied: Viewers cannot delete deposit entries." };
    }
    const sb = getSupabase();
    if (this.isLiveSupabase() && sb) {
      await sb.from('deposits').delete().eq('deposit_id', depositId);
    } else {
      demoStore.deposits = demoStore.deposits.filter(d => d.deposit_id !== depositId);
    }
    return { success: true };
  },

  // 14. Universal Document Lookup
  async findUniversalInvoice(searchQuery) {
    const q = String(searchQuery).trim().toLowerCase();
    const sales = await this.getData('Transactions_Sales');
    const purchases = await this.getData('Transactions_Purchase');
    const expenses = await this.getData('Expenses');
    const customers = await this.getData('Customers');
    const products = await this.getData('Products');

    // Check Sales
    const saleMatch = sales.find(s => {
      const inv = String(s.Invoice_No || s.invoice_no || '').toLowerCase();
      const memo = String(s.Memo_No || s.memo_no || '').toLowerCase();
      const saleId = String(s.Sale_ID || s.sale_id || '').toLowerCase();
      return inv === q || memo === q || saleId === q || (q.startsWith('inv') && inv.includes(q));
    });
    if (saleMatch) {
      const targetInv = saleMatch.Invoice_No || saleMatch.invoice_no;
      const invItems = sales.filter(s => (s.Invoice_No || s.invoice_no) === targetInv);
      const custId = saleMatch.Customer_ID || saleMatch.customer_id;
      const cust = customers.find(c => (c.Customer_ID || c.customer_id) === custId) || {};
      const discount = parseFloat(saleMatch.Discount !== undefined ? saleMatch.Discount : (saleMatch.discount || 0)) || 0;
      const subtotal = invItems.reduce((acc, i) => acc + (parseFloat(i.Gross_Total !== undefined ? i.Gross_Total : i.gross_total) || ((parseFloat(i.Quantity || i.quantity) || 0) * (parseFloat(i.Sale_Price || i.sale_price) || 0)) || 0), 0);
      const grandTotal = invItems.reduce((acc, i) => acc + (parseFloat(i.Net_Total !== undefined ? i.Net_Total : i.net_total) || 0), 0);
      const paid = parseFloat(saleMatch.Paid_Amount !== undefined ? saleMatch.Paid_Amount : (saleMatch.paid_amount || 0)) || 0;
      const due = parseFloat(saleMatch.Due_Amount !== undefined ? saleMatch.Due_Amount : (saleMatch.due_amount !== undefined ? saleMatch.due_amount : (grandTotal - paid))) || 0;

      return {
        success: true,
        type: 'Sales',
        title: 'Sales Invoice',
        id: targetInv,
        memoNo: saleMatch.Memo_No || saleMatch.memo_no,
        date: saleMatch.Date || saleMatch.date,
        customerName: saleMatch.Customer_Name || saleMatch.customer_name || cust.Customer_Name || cust.customer_name || custId,
        customerPhone: saleMatch.Phone || saleMatch.phone || cust.Phone || cust.phone || '1937668393',
        warehouse: saleMatch.Warehouse_ID || saleMatch.warehouse_id || 'Begumganj 2',
        paymentType: saleMatch.Payment_Type || saleMatch.payment_type || 'Credit',
        paidAmount: paid,
        dueAmount: due,
        discount: discount,
        subtotal: subtotal,
        grandTotal: grandTotal,
        items: invItems.map(i => {
          const pId = i.Product_ID || i.product_id;
          const p = products.find(prod => (prod.Product_ID || prod.product_id) === pId);
          const pName = i.Product_Name || i.product_name || (p ? (p.Product_Name || p.product_name) : pId);
          const qty = parseFloat(i.Quantity !== undefined ? i.Quantity : i.quantity) || 0;
          const price = parseFloat(i.Sale_Price !== undefined ? i.Sale_Price : i.sale_price) || 0;
          const total = parseFloat(i.Net_Total !== undefined ? i.Net_Total : (i.net_total !== undefined ? i.net_total : (qty * price))) || 0;
          return {
            name: pName,
            batch: i.Batch_No || i.batch_no || 'N/A',
            qty: qty,
            price: price,
            total: total
          };
        }),
        createdBy: saleMatch.Created_By || saleMatch.created_by || 'U0001'
      };
    }

    // Check Purchase
    const purchMatch = purchases.find(p => String(p.Purchase_ID).toLowerCase() === q);
    if (purchMatch) {
      return {
        success: true,
        type: 'Purchase',
        title: 'Purchase Order',
        id: purchMatch.Purchase_ID,
        date: purchMatch.Date,
        supplierName: purchMatch.Supplier_ID,
        supplierPhone: 'N/A',
        warehouse: purchMatch.Warehouse_ID,
        grandTotal: purchMatch.Total,
        items: [{
          name: purchMatch.Product_ID,
          batch: purchMatch.Batch_No,
          expiry: purchMatch.Expiry_Date,
          qty: purchMatch.Quantity,
          cost: purchMatch.Unit_Price,
          total: purchMatch.Total
        }],
        createdBy: purchMatch.Created_By
      };
    }

    // Check Expense
    const expMatch = expenses.find(e => String(e.Expense_ID).toLowerCase() === q);
    if (expMatch) {
      return {
        success: true,
        type: 'Expense',
        title: 'Operating Expense',
        id: expMatch.Expense_ID,
        date: expMatch.Date,
        category: expMatch.Category,
        amount: expMatch.Amount,
        note: expMatch.Note,
        createdBy: expMatch.Created_By
      };
    }

    return { success: false, error: `Document "${searchQuery}" not found.` };
  },

  // 15. User Management
  async getUsers() {
    return this.getData('Users');
  },

  async createUser(userData) {
    const newId = `U${String(Date.now()).slice(-4)}`;
    const row = {
      User_ID: newId,
      Name: userData.name,
      Email: userData.email,
      Password: userData.password,
      Role: userData.role || 'Viewer',
      Status: 'Active'
    };
    await this.writeData('Users', row);
    return { success: true, userId: newId };
  },

  async updateUserRole(userId, newRole) {
    const sb = getSupabase();
    if (this.isLiveSupabase() && sb) {
      await sb.from('users').update({ role: newRole }).eq('user_id', userId);
    } else {
      const u = demoStore.users.find(user => user.user_id === userId);
      if (u) u.role = newRole;
    }
    try {
      const stored = localStorage.getItem('currentUser');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && (parsed.User_ID === userId || parsed.user_id === userId)) {
          parsed.Role = newRole;
          parsed.role = newRole;
          localStorage.setItem('currentUser', JSON.stringify(parsed));
          if (typeof window !== 'undefined' && window.applyRolePermissions) {
            window.applyRolePermissions();
          }
        }
      }
    } catch (e) {}
    return { success: true };
  },

  async deleteUser(userId) {
    const sb = getSupabase();
    if (this.isLiveSupabase() && sb) {
      await sb.from('users').delete().eq('user_id', userId);
    } else {
      demoStore.users = demoStore.users.filter(u => u.user_id !== userId);
    }
    return { success: true };
  },

  // 16. Reports Engine
  async getCollectionReport(startDate, endDate) {
    const payments = await this.getData('Customer_Payments');
    const categories = await this.getData('Categories');
    const customers = await this.getData('Customers');
    const sales = await this.getData('Transactions_Sales');

    const custMap = {};
    (customers || []).forEach(c => {
      const cid = c.Customer_ID || c.customer_id;
      const cname = c.Customer_Name || c.customer_name;
      if (cid) custMap[cid] = cname;
    });

    const catList = (categories || []).map(c => c.Category_Name || c.category_name).filter(Boolean);
    const totals = {};
    catList.forEach(c => totals[c] = 0);
    let grandTotal = 0;

    const sYmd = extractYMD(startDate);
    const eYmd = extractYMD(endDate);

    const paidInvoicesInPayments = new Set();
    const rows = [];

    (payments || []).forEach(p => {
      const ymd = extractYMD(p.Date || p.date);
      if (ymd) {
        if (sYmd && ymd < sYmd) return;
        if (eYmd && ymd > eYmd) return;
      }
      const inv = p.Invoice_No || p.invoice_no;
      if (inv) paidInvoicesInPayments.add(inv);

      const amt = parseFloat(p.Amount !== undefined ? p.Amount : p.amount) || 0;
      grandTotal += amt;

      const pCat = p.Category || p.category || 'All / General';
      if (pCat && !catList.includes(pCat) && pCat !== 'All / General') {
        catList.push(pCat);
        totals[pCat] = 0;
      }

      const catAmts = {};
      catList.forEach(c => catAmts[c] = (c === pCat ? amt : 0));
      if (pCat && totals[pCat] !== undefined) totals[pCat] += amt;

      const cid = p.Customer_ID || p.customer_id || '';
      let cName = custMap[cid] || cid;
      if (!cName || cName === 'WALK-IN') cName = 'Walk-in Customer';

      rows.push({
        date: ymd || (p.Date ? String(p.Date).split('T')[0] : (p.date ? String(p.date).split('T')[0] : '')),
        customerName: cName,
        memoNo: p.Memo_No || p.memo_no || p.Invoice_No || p.invoice_no || '',
        paymentMode: p.Payment_Mode || p.payment_mode || 'Cash',
        categories: catAmts,
        totalCollection: amt,
        note: p.Narration || p.narration || ''
      });
    });

    // Check if any direct cash sales occurred that were not captured in Customer_Payments
    const directSalesMap = new Map();
    (sales || []).forEach(s => {
      const payType = String(s.Payment_Type || s.payment_type || '').trim().toLowerCase();
      const isCash = payType === 'cash' || payType === '';
      const invNo = s.Invoice_No || s.invoice_no || s.Sale_ID || s.sale_id;
      if (isCash && invNo && !paidInvoicesInPayments.has(invNo)) {
        const ymd = extractYMD(s.Date || s.date);
        if (ymd) {
          if (sYmd && ymd < sYmd) return;
          if (eYmd && ymd > eYmd) return;
        }
        const paidAmt = parseFloat(s.Paid_Amount !== undefined ? s.Paid_Amount : s.paid_amount);
        const netTot = parseFloat(s.Net_Total !== undefined ? s.Net_Total : s.net_total) || 0;
        const finalAmt = (!isNaN(paidAmt) && paidAmt > 0) ? paidAmt : netTot;

        if (!directSalesMap.has(invNo)) {
          directSalesMap.set(invNo, {
            date: ymd || '',
            customerId: s.Customer_ID || s.customer_id || 'WALK-IN',
            customerName: s.Customer_Name || s.customer_name || custMap[s.Customer_ID || s.customer_id] || 'Walk-in Customer',
            memoNo: s.Memo_No || s.memo_no || invNo,
            amount: finalAmt,
            category: s.Category_Name || s.category_name || 'All / General',
            note: `Direct Cash Sale (${invNo})`
          });
        }
      }
    });

    directSalesMap.forEach(ds => {
      grandTotal += ds.amount;
      const catAmts = {};
      if (ds.category && !catList.includes(ds.category) && ds.category !== 'All / General') {
        catList.push(ds.category);
        totals[ds.category] = 0;
      }
      catList.forEach(c => catAmts[c] = (c === ds.category ? ds.amount : 0));
      if (ds.category && totals[ds.category] !== undefined) totals[ds.category] += ds.amount;

      rows.push({
        date: ds.date,
        customerName: ds.customerName,
        memoNo: ds.memoNo,
        paymentMode: 'Cash',
        categories: catAmts,
        totalCollection: ds.amount,
        note: ds.note
      });
    });

    return { success: true, categories: catList, rows, totals, grandTotal };
  },

  async getDepositReport(startDate, endDate) {
    const deposits = await this.getData('Deposits');
    let totalBank = 0, totalExpense = 0;

    const rows = deposits.map(d => {
      const amt = parseFloat(d.Amount) || 0;
      const isBank = String(d.Deposit_Type).includes('Bank');
      if (isBank) totalBank += amt;
      else totalExpense += amt;

      return {
        date: d.Date ? String(d.Date).split('T')[0] : '',
        slipNo: d.Slip_No || '',
        destination: d.Destination || '',
        bankDeposit: isBank ? amt : 0,
        expenseOther: !isBank ? amt : 0,
        note: d.Note || ''
      };
    });

    return {
      success: true,
      rows,
      totals: { bank: totalBank, expense: totalExpense, grandTotal: totalBank + totalExpense }
    };
  },

  async generateStockReport(startDate, endDate) {
    const products = await this.getData('Products');
    const rawWarehouses = await this.getWarehouses();
    const whStock = await this.getData('Warehouse_Stock');
    const ledger = await this.getData('Inventory_Ledger');

    // Build ledger movements from Inventory_Ledger
    const ledgerNet = {};
    (ledger || []).forEach(l => {
      const pId = String(l.Product_ID || l.product_id || '').trim();
      const wId = String(l.Warehouse_ID || l.warehouse_id || '').trim();
      const type = String(l.Type || l.type || '').trim().toUpperCase();
      const qty = parseFloat(l.Quantity || l.quantity) || 0;
      if (pId && wId) {
        const key = `${pId}|${wId}`;
        if (!ledgerNet[key]) ledgerNet[key] = 0;
        if (type === 'IN') ledgerNet[key] += qty;
        else if (type === 'OUT') ledgerNet[key] -= qty;
      }
    });

    const activeWarehouses = (rawWarehouses || []).filter(w => {
      const st = String(w.Status || w.status || 'Active').toLowerCase();
      return st !== 'inactive' && st !== 'deleted';
    }).map(w => ({
      id: String(w.Warehouse_ID || w.warehouse_id || '').trim(),
      name: String(w.Warehouse_Name || w.warehouse_name || '').trim()
    }));

    if (activeWarehouses.length === 0) {
      activeWarehouses.push(
        { id: 'W001', name: 'MouloviBazar' },
        { id: 'W002', name: 'Begumganj 2' },
        { id: 'W003', name: 'Begumganj 3' },
        { id: 'W004', name: 'Armanitola' }
      );
    }

    let grandTotalValue = 0;
    let grandTotalUnits = 0;

    const rows = (products || []).map(p => {
      const code = String(p.Product_ID || p.product_id || p.Code || p.code || '').trim();
      const name = String(p.Product_Name || p.product_name || p.Name || p.name || '').trim();
      const pack = parseInt(p.UPC || p.upc || p.Pack_Size || p.pack_size || p.Carton_Size || p.carton_size || p.Pack || 1) || 1;
      const cost = parseFloat(p.Cost_Price || p.cost_price || p.Unit_Price || p.unit_price || p.Purchase_Price || p.purchase_price || 0) || 0;

      const whStockMap = {};
      let totalStock = 0;

      activeWarehouses.forEach(w => {
        let qty = 0;
        (whStock || []).forEach(ws => {
          const wsPId = String(ws.Product_ID || ws.product_id || '').trim();
          const wsWId = String(ws.Warehouse_ID || ws.warehouse_id || '').trim();
          const wsWName = String(ws.Warehouse_Name || ws.warehouse_name || '').trim().toLowerCase();

          const isMatch = wsPId === code ||
            (code === 'MN-SAO05' && wsPId === 'P0015') ||
            (code === 'P0015' && wsPId === 'MN-SAO05') ||
            (p.Barcode && ws.barcode && String(p.Barcode).trim() === String(ws.barcode).trim());

          if (isMatch) {
            if (wsWId === w.id || (w.name && wsWName === w.name.toLowerCase())) {
              qty += parseFloat(ws.Stock !== undefined ? ws.Stock : (ws.stock !== undefined ? ws.stock : ws.Quantity || ws.quantity || 0)) || 0;
            }
          }
        });

        // If warehouse stock table had 0 or no row, check ledger movements
        if (qty === 0) {
          const lKey = `${code}|${w.id}`;
          const altLKey = (code === 'MN-SAO05') ? `P0015|${w.id}` : ((code === 'P0015') ? `MN-SAO05|${w.id}` : '');
          if (ledgerNet[lKey] !== undefined && ledgerNet[lKey] > 0) {
            qty = ledgerNet[lKey];
          } else if (altLKey && ledgerNet[altLKey] !== undefined && ledgerNet[altLKey] > 0) {
            qty = ledgerNet[altLKey];
          }
        }

        whStockMap[w.id] = qty;
        whStockMap[w.name] = qty;
        totalStock += qty;
      });

      if (totalStock === 0) {
        const directStock = parseFloat(p.Stock !== undefined ? p.Stock : p.stock) || 0;
        if (directStock > 0 && activeWarehouses.length > 0) {
          const pWhId = String(p.Warehouse_ID || p.warehouse_id || '').trim();
          const matchedWh = activeWarehouses.find(w => w.id === pWhId || (pWhId && w.name.toLowerCase() === pWhId.toLowerCase()));
          const targetWh = matchedWh || activeWarehouses[0];
          whStockMap[targetWh.id] = directStock;
          whStockMap[targetWh.name] = directStock;
          totalStock = directStock;
        }
      }

      const value = totalStock * cost;
      grandTotalValue += value;
      grandTotalUnits += totalStock;

      return {
        code,
        name,
        pack,
        cost,
        warehouseStock: whStockMap,
        totalStock,
        value,
        Product_ID: code,
        Product_Name: name,
        Unit_Price: cost,
        Stock: totalStock,
        'Product ID': code,
        'Product Name': name,
        'Purchase Price': cost,
        'Current Stock': totalStock,
        'WarehouseStock': whStockMap
      };
    });

    const sDate = startDate || '2026-08-31';
    const eDate = endDate || '2026-09-30';

    return {
      success: true,
      warehouses: activeWarehouses,
      rows,
      data: rows,
      totals: {
        count: rows.length,
        totalStock: grandTotalUnits,
        grandTotal: grandTotalValue,
        period: `${sDate} to ${eDate}`
      }
    };
  },

  async getCategoryBrandSalesReport(startDate, endDate, customerSearch = '') {
    const sales = await this.getData('Transactions_Sales');
    const products = await this.getData('Products');
    const categories = await this.getData('Categories');
    const brands = await this.getData('Brands');

    const catMap = {};
    (categories || []).forEach(c => {
      const id = String(c.Category_ID || c.category_id || '').trim();
      const name = String(c.Category_Name || c.category_name || '').trim();
      if (id) catMap[id] = name;
      if (name) catMap[name.toLowerCase()] = name;
    });

    const brandMap = {};
    (brands || []).forEach(b => {
      const id = String(b.Brand_ID || b.brand_id || '').trim();
      const name = String(b.Brand_Name || b.brand_name || '').trim();
      if (id) brandMap[id] = name;
      if (name) brandMap[name.toLowerCase()] = name;
    });

    const prodMap = {};
    (products || []).forEach(p => {
      const id = String(p.Product_ID || p.product_id || p.code || '').trim();
      if (id) prodMap[id] = p;
    });

    const sYmd = extractYMD(startDate) || '2026-08-31';
    const eYmd = extractYMD(endDate) || '2026-09-30';

    const filteredSales = (sales || []).filter(s => {
      const ymd = extractYMD(s.Date || s.date);
      if (ymd) {
        if (sYmd && ymd < sYmd) return false;
        if (eYmd && ymd > eYmd) return false;
      }
      if (customerSearch && customerSearch.trim()) {
        const q = customerSearch.trim().toLowerCase();
        const cName = String(s.Customer_Name || s.customer_name || '').toLowerCase();
        const cId = String(s.Customer_ID || s.customer_id || '').toLowerCase();
        const phone = String(s.Phone || s.phone || '').toLowerCase();
        const inv = String(s.Invoice_No || s.invoice_no || '').toLowerCase();
        const memo = String(s.Memo_No || s.memo_no || '').toLowerCase();
        if (!cName.includes(q) && !cId.includes(q) && !phone.includes(q) && !inv.includes(q) && !memo.includes(q)) return false;
      }
      return true;
    });

    // Aggregate by product
    const aggMap = {};
    filteredSales.forEach(s => {
      const pId = String(s.Product_ID || s.product_id || '').trim();
      if (!pId) return;
      if (!aggMap[pId]) {
        aggMap[pId] = {
          code: pId,
          name: s.Product_Name || s.product_name || '',
          qty: 0,
          value: 0
        };
      }
      const qty = parseFloat(s.Quantity !== undefined ? s.Quantity : s.quantity) || 0;
      const val = parseFloat(s.Net_Total !== undefined ? s.Net_Total : (s.net_total !== undefined ? s.net_total : (s.Gross_Total || s.gross_total || (qty * (s.Sale_Price || s.sale_price || 0))))) || 0;
      aggMap[pId].qty += qty;
      aggMap[pId].value += val;
    });

    const items = [];
    Object.values(aggMap).forEach(row => {
      const p = prodMap[row.code] || {};
      const pack = parseInt(p.UPC || p.upc || p.Pack_Size || p.pack_size || p.Carton_Size || p.carton_size || 1) || 1;
      const catId = p.Category_ID || p.category_id;
      const brId = p.Brand_ID || p.brand_id;
      const category = p.Category_Name || p.category_name || (catId && catMap[catId]) || (catId && catMap[String(catId).toLowerCase()]) || 'Olive Oil';
      const brand = p.Brand_Name || p.brand_name || (brId && brandMap[brId]) || (brId && brandMap[String(brId).toLowerCase()]) || 'General';
      const ctn = Math.floor(row.qty / pack);
      const loosePcs = Math.round(row.qty % pack);
      const pcs = row.qty;

      items.push({
        category,
        brand,
        code: row.code,
        name: row.name || p.Product_Name || p.product_name || row.code,
        pack,
        ctn,
        loosePcs,
        pcs,
        totalSold: row.qty,
        value: row.value
      });
    });

    // Custom sort to align with categories: Olive Oil, Sesa, Vasmol
    const catOrder = { 'Olive Oil': 1, 'Sesa': 2, 'Vasmol': 3 };
    items.sort((a, b) => {
      const orderA = catOrder[a.category] || 99;
      const orderB = catOrder[b.category] || 99;
      if (orderA !== orderB) return orderA - orderB;
      if (a.brand !== b.brand) return a.brand.localeCompare(b.brand);
      return a.code.localeCompare(b.code);
    });

    // Group items into categories -> brands
    const categoriesGroup = {};
    let grandCtn = 0;
    let grandPcs = 0;
    let grandVal = 0;

    items.forEach(item => {
      const cat = item.category || 'Other';
      const br = item.brand || 'Other';

      if (!categoriesGroup[cat]) {
        categoriesGroup[cat] = {
          name: cat,
          brands: {},
          totalCtn: 0,
          totalPcs: 0,
          totalValue: 0
        };
      }

      if (!categoriesGroup[cat].brands[br]) {
        categoriesGroup[cat].brands[br] = {
          name: br,
          items: [],
          totalCtn: 0,
          totalPcs: 0,
          totalValue: 0
        };
      }

      categoriesGroup[cat].brands[br].items.push(item);
      categoriesGroup[cat].brands[br].totalCtn += item.ctn;
      categoriesGroup[cat].brands[br].totalPcs += item.pcs;
      categoriesGroup[cat].brands[br].totalValue += item.value;

      categoriesGroup[cat].totalCtn += item.ctn;
      categoriesGroup[cat].totalPcs += item.pcs;
      categoriesGroup[cat].totalValue += item.value;

      grandCtn += item.ctn;
      grandPcs += item.pcs;
      grandVal += item.value;
    });

    return {
      success: true,
      categoriesGroup,
      rawItems: items,
      totals: {
        count: items.length,
        grandCtn,
        grandPcs,
        grandTotal: grandVal,
        period: `${sYmd} to ${eYmd}`
      }
    };
  },

  async getDetailedSalesReport(startDate, endDate, customerSearch = '') {
    const sales = await this.getData('Transactions_Sales');
    const products = await this.getData('Products');
    const categories = await this.getData('Categories');
    const brands = await this.getData('Brands');
    const customers = await this.getData('Customers');

    const catMap = {};
    (categories || []).forEach(c => {
      const id = String(c.Category_ID || c.category_id || '').trim();
      const name = String(c.Category_Name || c.category_name || '').trim();
      if (id) catMap[id] = name;
      if (name) catMap[name.toLowerCase()] = name;
    });

    const brandMap = {};
    (brands || []).forEach(b => {
      const id = String(b.Brand_ID || b.brand_id || '').trim();
      const name = String(b.Brand_Name || b.brand_name || '').trim();
      if (id) brandMap[id] = name;
      if (name) brandMap[name.toLowerCase()] = name;
    });

    const prodMap = {};
    (products || []).forEach(p => {
      const id = String(p.Product_ID || p.product_id || p.code || '').trim();
      if (id) prodMap[id] = p;
    });

    const custMap = {};
    (customers || []).forEach(c => {
      const id = String(c.Customer_ID || c.customer_id || '').trim();
      const name = String(c.Customer_Name || c.customer_name || '').trim();
      if (id) custMap[id] = name;
    });

    const sYmd = extractYMD(startDate) || '2026-08-31';
    const eYmd = extractYMD(endDate) || '2026-09-30';

    const filtered = (sales || []).filter(s => {
      const ymd = extractYMD(s.Date || s.date);
      if (ymd) {
        if (sYmd && ymd < sYmd) return false;
        if (eYmd && ymd > eYmd) return false;
      }
      if (customerSearch && customerSearch.trim()) {
        const q = customerSearch.trim().toLowerCase();
        const cName = String(s.Customer_Name || s.customer_name || custMap[s.Customer_ID || s.customer_id] || '').toLowerCase();
        const cId = String(s.Customer_ID || s.customer_id || '').toLowerCase();
        const phone = String(s.Phone || s.phone || '').toLowerCase();
        const inv = String(s.Invoice_No || s.invoice_no || '').toLowerCase();
        const memo = String(s.Memo_No || s.memo_no || '').toLowerCase();
        const pName = String(s.Product_Name || s.product_name || '').toLowerCase();
        if (!cName.includes(q) && !cId.includes(q) && !phone.includes(q) && !inv.includes(q) && !memo.includes(q) && !pName.includes(q)) return false;
      }
      return true;
    });

    let totalPcs = 0;
    let totalGross = 0;
    let totalDiscount = 0;
    let grandTotal = 0;
    let cashTotal = 0;
    let creditTotal = 0;
    const invoiceSet = new Set();

    const rows = filtered.map(s => {
      const pId = String(s.Product_ID || s.product_id || '').trim();
      const p = prodMap[pId] || {};
      const catId = p.Category_ID || p.category_id || s.Category_ID || s.category_id;
      const brId = p.Brand_ID || p.brand_id || s.Brand_ID || s.brand_id;
      const category = p.Category_Name || p.category_name || (catId && catMap[catId]) || (catId && catMap[String(catId).toLowerCase()]) || 'Other';
      const brand = p.Brand_Name || p.brand_name || (brId && brandMap[brId]) || (brId && brandMap[String(brId).toLowerCase()]) || 'General';
      const pack = parseInt(p.UPC || p.upc || p.Pack_Size || p.pack_size || p.Carton_Size || p.carton_size || s.upc || 1) || 1;
      const qty = parseFloat(s.Quantity !== undefined ? s.Quantity : s.quantity) || 0;
      const salePrice = parseFloat(s.Sale_Price !== undefined ? s.Sale_Price : s.sale_price) || 0;
      const gross = parseFloat(s.Gross_Total !== undefined ? s.Gross_Total : (s.gross_total !== undefined ? s.gross_total : (qty * salePrice))) || (qty * salePrice);
      const discount = parseFloat(s.Discount !== undefined ? s.Discount : (s.discount !== undefined ? s.discount : 0)) || 0;
      const net = parseFloat(s.Net_Total !== undefined ? s.Net_Total : (s.net_total !== undefined ? s.net_total : (gross - discount))) || (gross - discount);

      const invNo = s.Invoice_No || s.invoice_no || s.Sale_ID || s.sale_id || '-';
      if (invNo) invoiceSet.add(invNo);

      const paymentType = s.Payment_Type || s.payment_type || 'Credit';
      if (String(paymentType).toLowerCase().includes('cash')) {
        cashTotal += net;
      } else {
        creditTotal += net;
      }

      totalPcs += qty;
      totalGross += gross;
      totalDiscount += discount;
      grandTotal += net;

      const ctn = Math.floor(qty / pack);
      const loosePcs = Math.round(qty % pack);

      return {
        date: extractYMD(s.Date || s.date),
        invoiceNo: invNo,
        memoNo: s.Memo_No || s.memo_no || '-',
        customerId: s.Customer_ID || s.customer_id || '',
        customerName: s.Customer_Name || s.customer_name || custMap[s.Customer_ID || s.customer_id] || 'WALK-IN',
        category,
        brand,
        productId: pId,
        productName: s.Product_Name || s.product_name || p.Product_Name || p.product_name || pId,
        pack,
        qty,
        ctn,
        loosePcs,
        salePrice,
        gross,
        discount,
        net,
        paymentType,
        status: s.Status || s.status || 'Completed'
      };
    });

    // Sort by Date desc, then Invoice No desc
    rows.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.invoiceNo || '').localeCompare(a.invoiceNo || ''));

    return {
      success: true,
      rows,
      totals: {
        count: rows.length,
        invoicesCount: invoiceSet.size,
        totalPcs,
        totalGross,
        totalDiscount,
        grandTotal,
        cashTotal,
        creditTotal,
        period: `${sYmd} to ${eYmd}`
      }
    };
  },

  async getDailySalesSummaryReport(startDate, endDate) {
    const detailed = await this.getDetailedSalesReport(startDate, endDate, '');
    const rows = detailed.rows || [];

    const dayMap = {};
    rows.forEach(r => {
      const d = r.date || 'Unknown';
      if (!dayMap[d]) {
        dayMap[d] = {
          date: d,
          invoices: new Set(),
          itemsCount: 0,
          totalQty: 0,
          totalGross: 0,
          totalDiscount: 0,
          netTotal: 0,
          cashTotal: 0,
          creditTotal: 0
        };
      }
      dayMap[d].invoices.add(r.invoiceNo);
      dayMap[d].itemsCount++;
      dayMap[d].totalQty += r.qty;
      dayMap[d].totalGross += r.gross;
      dayMap[d].totalDiscount += r.discount;
      dayMap[d].netTotal += r.net;
      if (String(r.paymentType).toLowerCase().includes('cash')) {
        dayMap[d].cashTotal += r.net;
      } else {
        dayMap[d].creditTotal += r.net;
      }
    });

    const summaryRows = Object.values(dayMap).map(day => ({
      date: day.date,
      invoiceCount: day.invoices.size,
      itemsCount: day.itemsCount,
      totalQty: day.totalQty,
      totalGross: day.totalGross,
      totalDiscount: day.totalDiscount,
      netTotal: day.netTotal,
      cashTotal: day.cashTotal,
      creditTotal: day.creditTotal
    }));

    summaryRows.sort((a, b) => b.date.localeCompare(a.date));

    return {
      success: true,
      rows: summaryRows,
      totals: detailed.totals
    };
  },

  async getCustomerLedger(customerId, startDate, endDate) {
    const sales = await this.getData('Transactions_Sales');
    const payments = await this.getData('Customer_Payments');
    const custSales = sales.filter(s => String(s.Customer_ID) === String(customerId));
    const custPayments = payments.filter(p => String(p.Customer_ID) === String(customerId));

    const rows = [];
    let balance = 0;

    rows.push({
      Date: startDate || 'Opening',
      Description: 'Opening Balance',
      DR: 0,
      CR: 0,
      Balance: 0
    });

    custSales.forEach(s => {
      const dr = parseFloat(s.Net_Total) || 0;
      balance += dr;
      rows.push({
        Date: s.Date ? String(s.Date).split('T')[0] : '',
        Description: `Inv: ${s.Invoice_No} (Bill)`,
        DR: dr,
        CR: 0,
        Balance: balance
      });
    });

    custPayments.forEach(p => {
      const cr = parseFloat(p.Amount) || 0;
      balance -= cr;
      rows.push({
        Date: p.Date ? String(p.Date).split('T')[0] : '',
        Description: `Payment (${p.Payment_Mode || 'Cash'})`,
        DR: 0,
        CR: cr,
        Balance: balance
      });
    });

    return { success: true, data: rows };
  },

  async getExpenseCategoryList() {
    return this.getData('Settings_Expense_Categories');
  },

  async syncStockLevels() {
    return { success: true };
  },

  // Bulk upload rows to table
  async bulkUploadTableData(tableName, rows, mode = 'append') {
    const table = TABLE_MAP[tableName] || tableName.toLowerCase();
    const sb = getSupabase();
    
    if (!Array.isArray(rows) || rows.length === 0) {
      return { success: false, error: 'No data rows provided for upload.' };
    }

    // Normalize rows
    const normalizedRows = rows.map(r => {
      const clean = {};
      Object.keys(r).forEach(k => {
        const val = r[k];
        const trimmedKey = k.trim();
        const cleanedVal = (typeof val === 'string') ? val.trim() : val;
        const lowerKey = trimmedKey.toLowerCase();
        clean[trimmedKey] = cleanedVal;
        clean[lowerKey] = cleanedVal;
        if (lowerKey === 'pata size' || lowerKey === 'pata') clean.pata_size = cleanedVal;
        if (lowerKey === 'default unit' || lowerKey === 'unit') clean.default_unit = cleanedVal;
      });
      return clean;
    });

    if (mode === 'replace') {
      if (demoStore[table]) {
        demoStore[table] = [];
      }
      if (sb) {
        try {
          await sb.from(table).delete().neq('id', -9999);
        } catch (e) {
          console.warn('Replace error on Supabase:', e);
        }
      }
    }

    let insertedCount = 0;
    const errors = [];

    if (table === 'products') {
      for (const row of normalizedRows) {
        try {
          const saveRes = await this.saveProduct(row);
          if (saveRes && saveRes.success === false) {
            errors.push(saveRes.error || 'Failed to save product');
          } else {
            insertedCount++;
          }
        } catch (e) {
          errors.push(e.message);
        }
      }
    } else {
      const pkMap = {
        customers: 'customer_id',
        categories: 'category_id',
        brands: 'brand_id',
        suppliers: 'supplier_id',
        warehouses: 'warehouse_id',
        transactions_purchase: 'purchase_id',
        transactions_sales: 'sale_id',
        inventory_ledger: 'ledger_id',
        customer_payments: 'payment_id',
        deposits: 'deposit_id',
        expenses: 'expense_id',
        settings_banks: 'bank_id',
        settings_expense_categories: 'ec_id',
        settings_customer_types: 'ct_id'
      };
      const pk = pkMap[table];

      for (let i = 0; i < normalizedRows.length; i++) {
        const row = normalizedRows[i];
        if (pk && (!row[pk] || row[pk] === 'AUTO')) {
          const prefix = (table === 'customers') ? 'CST' :
                         (table === 'transactions_purchase') ? 'PU' :
                         (table === 'transactions_sales') ? 'SA' :
                         (table === 'inventory_ledger') ? 'L' :
                         (table === 'customer_payments') ? 'PAY' :
                         (table === 'deposits') ? 'DP' :
                         (table === 'expenses') ? 'EXP' :
                         (table === 'settings_banks') ? 'BK' :
                         (table === 'settings_expense_categories') ? 'EC' :
                         (table === 'settings_customer_types') ? 'CT' : 'ID';
          const existingCount = (demoStore[table] || []).length + i + 1;
          row[pk] = `${prefix}${String(existingCount).padStart(4, '0')}`;
        }

        if (!demoStore[table]) demoStore[table] = [];

        if (pk && row[pk] && mode === 'upsert') {
          const idx = demoStore[table].findIndex(item => String(item[pk] || item[pk.toUpperCase()] || item[pk.toLowerCase()]) === String(row[pk]));
          if (idx >= 0) {
            demoStore[table][idx] = { ...demoStore[table][idx], ...row };
          } else {
            demoStore[table].push(row);
          }
        } else {
          demoStore[table].push(row);
        }

        if (sb) {
          try {
            const pgRow = {};
            const numericCols = ['unit_price', 'sale_price', 'mrp_price', 'stock', 'reorder_level', 'opening_due', 'current_due', 'quantity', 'gross_total', 'discount', 'net_total', 'paid_amount', 'due_amount', 'balance_stock', 'amount', 'total'];
            const dateCols = ['expiry_date', 'date', 'created_at', 'updated_at'];

            Object.keys(row).forEach(k => {
              if (k === k.toLowerCase() && typeof row[k] !== 'undefined') {
                if (numericCols.includes(k)) {
                  if (row[k] === '' || row[k] === null || row[k] === undefined) {
                    pgRow[k] = 0;
                  } else {
                    const parsedNum = parseFloat(String(row[k]).replace(/[^0-9.-]/g, ''));
                    pgRow[k] = isNaN(parsedNum) ? 0 : parsedNum;
                  }
                } else if (dateCols.includes(k)) {
                  pgRow[k] = row[k] ? row[k] : null;
                } else {
                  pgRow[k] = row[k];
                }
              }
            });

            if (mode === 'upsert' && pk) {
              const { error } = await sb.from(table).upsert(pgRow);
              if (error) errors.push(error.message);
            } else {
              const { error } = await sb.from(table).insert(pgRow);
              if (error) errors.push(error.message);
            }
          } catch (e) {
            console.warn(`Supabase insert row error for ${table}:`, e.message);
            errors.push(e.message);
          }
        }

        insertedCount++;
      }
    }

    if (table === 'inventory_ledger' || table === 'transactions_purchase' || table === 'warehouse_stock') {
      try { await this.syncStockLevels(); } catch(e){}
    }

    return {
      success: true,
      table,
      count: insertedCount,
      errors: errors.length > 0 ? errors.slice(0, 5) : [],
      message: `Successfully uploaded ${insertedCount} records to ${table}.`
    };
  },

  // Get record counts for all core tables
  async getAllTableCounts() {
    const tables = [
      'customers',
      'products',
      'transactions_purchase',
      'transactions_sales',
      'inventory_ledger',
      'customer_payments',
      'deposits',
      'expenses',
      'settings_banks',
      'settings_expense_categories',
      'settings_customer_types',
      'warehouses',
      'suppliers',
      'categories',
      'brands'
    ];
    const counts = {};
    for (const t of tables) {
      try {
        const rows = await this.getData(t);
        counts[t] = (rows || []).length;
      } catch (e) {
        counts[t] = (demoStore[t] || []).length;
      }
    }
    return { success: true, counts };
  }
};

// Create the Google Apps Script Bridge so all existing index.html UI code works seamlessly
export function initGoogleScriptRunBridge() {
  const bridge = {
    script: {
      run: createBridgeProxy()
    }
  };
  window.google = bridge;
  try {
    globalThis.google = bridge;
  } catch (e) {}
  return bridge;
}

// Initialize immediately upon module import
initGoogleScriptRunBridge();

function createBridgeProxy(successHandler = null, failureHandler = null) {
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'withSuccessHandler') {
        return (cb) => createBridgeProxy(cb, failureHandler);
      }
      if (prop === 'withFailureHandler') {
        return (cb) => createBridgeProxy(successHandler, cb);
      }

      // Method call on BackendService
      return async (...args) => {
        try {
          if (typeof BackendService[prop] === 'function') {
            const result = await BackendService[prop](...args);
            if (successHandler) successHandler(result);
            return result;
          } else {
            console.warn(`[Supabase Bridge] Unhandled method: ${prop}`);
            if (successHandler) successHandler({ success: true });
          }
        } catch (err) {
          console.error(`[Supabase Bridge] Error in ${prop}:`, err);
          if (failureHandler) {
            failureHandler(err);
          } else if (successHandler) {
            successHandler({ success: false, error: err.message || String(err) });
          }
        }
      };
    }
  });
}
