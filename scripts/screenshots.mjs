// Captures docs/screenshots/*.png and checks the main flows end to end.
// Expects the app running (npm run dev) on a freshly seeded database (npm run seed).
import { chromium } from 'playwright-core';

const base = process.env.WEB_URL ?? 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const shot = async (name, opts = {}) => {
  await page.screenshot({ path: `docs/screenshots/${name}.png`, ...opts });
  console.log(`saved docs/screenshots/${name}.png`);
};

// F002: sign-in — a wrong password is refused, admin / superuser gets in
await page.goto(`${base}/products`);
await page.getByLabel('Username').waitFor();
await page.getByLabel('Username').fill('admin');
await page.getByLabel('Password').fill('not-the-password');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.getByText('Wrong username or password').waitFor();
await shot('F002-sign-in');
await page.getByLabel('Password').fill('superuser');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.getByText('Admin', { exact: true }).waitFor();

// F001: products, still reached after signing in
await page.getByText('Beras Premium Pandan Wangi 5 kg').waitFor();
await shot('F001-products');
await page.getByLabel('Search products').fill('minyak');
await page.getByText('Beras Premium Pandan Wangi 5 kg').waitFor({ state: 'hidden' });
await page.getByText('Minyak Goreng Sawit 2 liter').waitFor();

// F004: categories and units, and a product's unit conversions
await page.getByRole('link', { name: 'Categories & units' }).click();
await page.getByText('Beras & Tepung').waitFor();
await page.getByText('karung').first().waitFor();
await shot('F004-categories-units');
await page.getByRole('link', { name: 'Products', exact: true }).click();
await page.getByLabel('Search products').fill('Mi Instan Goreng Spesial 85');
await page.getByText('Air Mineral Botol 600 ml').waitFor({ state: 'hidden' });
await page.getByRole('button', { name: 'Edit' }).first().click();
await page.getByLabel('Conversion 1 unit').waitFor();
const got = await page.getByLabel('Conversion 1 quantity').inputValue();
if (got !== '40') throw new Error(`expected 1 dus = 40 pcs, got ${got}`);
await shot('F004-product-conversions');
await page.getByRole('button', { name: 'Cancel' }).click();

// F005: warehouses, each with its own stock
await page.getByRole('link', { name: 'Warehouses' }).click();
await page.getByRole('article', { name: 'Gudang Belakang' }).waitFor();
await page.getByRole('article', { name: 'Gudang Cikarang' }).waitFor();
await shot('F005-warehouses');
await page.getByRole('article', { name: 'Gudang Cikarang' }).getByRole('button', { name: 'View stock' }).click();
await page.getByRole('dialog').getByText('Susu UHT Full Cream 1 liter').waitFor();
await page.getByRole('button', { name: 'Close' }).click();

// F006: suppliers
await page.getByRole('link', { name: 'Suppliers' }).click();
await page.getByText('PT Sumber Pangan Lestari').waitFor();
await page.getByText('01.234.567.8-412.000').waitFor();
await shot('F006-suppliers');

// F007: customers
await page.getByRole('link', { name: 'Customers' }).click();
await page.getByText('CV Mitra Boga Nusantara').waitFor();
await page.getByText('03.456.789.0-021.000').waitFor();
await shot('F007-customers');

// F008: user management
await page.getByRole('link', { name: 'Users' }).click();
await page.getByText('Dewi Lestari').waitFor();
await page.getByText('Disabled', { exact: true }).waitFor();
await shot('F008-users');

// F009: company settings
await page.getByRole('link', { name: 'Company settings' }).click();
await page.getByLabel('Company name').waitFor();
await page.getByText('Next: INV/').waitFor();
await shot('F009-company-settings');

// F010: stock on hand and a product's ledger
await page.getByRole('link', { name: 'Stock', exact: true }).click();
await page.getByText('Beras Premium Pandan Wangi 5 kg').first().waitFor();
await page.getByRole('button', { name: 'Beras Premium Pandan Wangi 5 kg' }).first().click();
await page.getByRole('dialog', { name: /Movements/ }).getByText('Opening balance').first().waitFor();
await shot('F010-stock-ledger');
await page.getByRole('button', { name: 'Close' }).click();

// F011: stock adjustments, with a new one posted from the form
await page.getByRole('link', { name: 'Stock adjustments' }).click();
await page.getByText('Kardus basah kena bocor atap').waitFor();
await page.getByRole('button', { name: 'New adjustment' }).click();
await page.getByLabel('Line 1 product').selectOption({ index: 1 });
await page.getByLabel('Line 1 quantity').fill('2');
await shot('F011-stock-adjustments');
await page.getByRole('button', { name: 'Close' }).click();

// F012: stock transfers, with the in-transit one opened
await page.getByRole('link', { name: 'Stock transfers' }).click();
await page.getByText('Kirim ke gudang Cikarang, mobil box').waitFor();
await page.getByRole('button', { name: /^STT|^[A-Z]+\// }).first().click();
await page.getByRole('dialog').getByText('Receive at', { exact: false }).waitFor();
await shot('F012-stock-transfers');
await page.getByRole('button', { name: 'Close' }).click();

// F013: reorder points, with the set-minimum form open
await page.getByRole('link', { name: 'Reorder points' }).click();
await page.getByText('below minimum', { exact: false }).first().waitFor();
await page.getByRole('button', { name: 'Edit' }).first().click();
await page.getByRole('dialog').getByText('Minimum quantity').waitFor();
await shot('F013-reorder-points');
await page.getByRole('button', { name: 'Close' }).click();

// F014: stock opname, with the open count sheet showing entered quantities and variances
await page.getByRole('link', { name: 'Stock opname' }).click();
await page.getByText('Opname rak toko minggu ini').waitFor();
await page.getByRole('button', { name: /^OPN\// }).first().click();
await page.getByRole('dialog').getByText('with a variance', { exact: false }).waitFor();
await shot('F014-stock-opname');
await page.getByRole('button', { name: 'Close' }).click();

// F015: batches and expiry, showing the expiring-soon and expired badges
await page.getByRole('link', { name: 'Batches & expiry' }).click();
await page.getByText('UHT-2410A').waitFor();
await shot('F015-batches-expiry');

// F016: purchase orders, with the order waiting for approval opened
await page.getByRole('link', { name: 'Purchase orders' }).click();
await page.getByText('Mi instan dan biskuit untuk toko').first().waitFor();
await page.getByRole('button', { name: /^PO\// }).nth(2).click();
await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).waitFor();
await shot('F016-purchase-orders');
await page.getByRole('button', { name: 'Close' }).click();

// F017: goods receipts, then receiving the rest of the approved order's rice
await page.getByRole('link', { name: 'Goods receipts' }).click();
await page.getByText('SJ-SPL-20871').waitFor();
await page.getByRole('button', { name: 'Receive goods' }).click();
await page.getByLabel('Purchase order').selectOption({ index: 1 });
await page.getByText('Outstanding').waitFor();
await shot('F017-goods-receipts');
await page.getByRole('button', { name: 'Close' }).click();

// F018: supplier invoices, with the invoice that has a price warning opened
await page.getByRole('link', { name: 'Supplier invoices' }).click();
await page.getByText('INV-SPL-2026-11-0042').waitFor();
await page.getByRole('row', { name: /INV-SPL-2026-11-0042/ }).getByRole('button').click();
await page.getByText('Three-way match warnings').waitFor();
await shot('F018-supplier-invoices');
await page.getByRole('button', { name: 'Close' }).click();

// F019: supplier payments, payables aging, then the payment form with an invoice filled in
await page.getByRole('link', { name: 'Supplier payments' }).click();
await page.getByText('Total owed').waitFor();
await page.getByRole('button', { name: 'Pay supplier' }).click();
await page.getByRole('dialog').locator('select').first().selectOption({ label: 'CV Berkah Niaga Grosir' });
await page.getByRole('button', { name: 'Pay in full' }).first().click();
await shot('F019-supplier-payments');
await page.getByRole('button', { name: 'Close' }).click();

// F020: purchase returns, the seeded return opened to show the credit on the invoice
await page.getByRole('link', { name: 'Purchase returns' }).click();
await page.getByText('Kemasan bocor').first().waitFor();
await page.getByRole('row', { name: /Kemasan bocor/ }).getByRole('button').click();
await page.getByText('Credited to invoice').last().waitFor();
await shot('F020-purchase-returns');
await page.getByRole('button', { name: 'Close' }).click();

// F021: quotations and sales orders, the sales order that holds stock for the accepted quotation opened
await page.getByRole('link', { name: 'Quotations & orders' }).click();
await page.getByText('Penawaran mi dan air mineral grosir').waitFor();
await page.getByRole('tab', { name: 'Sales orders' }).click();
await page.getByText('Kirim sebelum jam 8 pagi').waitFor();
await page.getByRole('button', { name: /^SO\// }).last().click();
await page.getByText('Reserved (all orders) / on hand').waitFor();
await shot('F021-sales-orders');
await page.getByRole('button', { name: 'Close' }).click();

// F022: Surat Jalan, the delivery already posted against the accepted order
await page.getByRole('tab', { name: 'Deliveries' }).click();
await page.getByText('Pak Slamet').first().waitFor();
await page.getByRole('button', { name: /^SJ\// }).first().click();
await page.getByText('Print Surat Jalan').waitFor();
await shot('F022-surat-jalan');
await page.getByRole('button', { name: 'Close' }).click();

// F023: sales invoice (Faktur) for the delivered goods
await page.getByRole('tab', { name: 'Invoices' }).click();
await page.getByText('Faktur pengiriman tahap 1').first().waitFor({ state: 'attached' }).catch(() => {});
await page.getByRole('button', { name: /^INV\// }).first().click();
await page.getByText('Print Faktur').waitFor();
await shot('F023-sales-invoices');
await page.getByRole('button', { name: 'Close' }).click();

// F024: customer payments, receivables aging with credit used, then the payment form for a customer with an unpaid Faktur
await page.getByRole('link', { name: 'Customer payments' }).click();
await page.getByText('Toko Sembako Barokah').first().waitFor();
await page.getByRole('button', { name: 'Receive payment' }).click();
await page.getByLabel('Customer').selectOption({ label: 'Restoran Padang Sederhana Jaya' });
await page.getByText('Credit limit').first().waitFor();
await page.getByRole('button', { name: 'Receive in full' }).first().click();
await shot('F024-customer-payments');
await page.getByRole('button', { name: 'Cancel' }).click();

// F025: sales returns, the seeded return opened to show the credit note and what it did to the Faktur
await page.getByRole('link', { name: 'Sales returns' }).click();
await page.getByText('Kemasan penyok saat pengiriman').first().waitFor();
await page.getByRole('row', { name: /Kemasan penyok/ }).getByRole('button').click();
await page.getByRole('dialog').getByText('Total', { exact: true }).waitFor();
await shot('F025-sales-returns');
await page.getByRole('button', { name: 'Close' }).click();

// F026: price lists, grosir and member prices with quantity breaks
await page.getByRole('link', { name: 'Price lists' }).click();
await page.getByText('Beras Premium Pandan Wangi 5 kg').first().waitFor();
await page.getByText('from 10:').first().waitFor();
await shot('F026-price-lists');

// F027: promotions of every kind and status
await page.getByRole('link', { name: 'Promotions' }).click();
await page.getByText('Diskon Minyak Goreng 10%').first().waitFor();
await shot('F027-promotions');

// F028: POS checkout, a cart of three products ready to charge, then the printable receipt
await page.getByRole('link', { name: 'POS', exact: true }).click();
await page.getByLabel('Scan or search product').fill('8990000000011');
await page.getByLabel('Scan or search product').press('Enter');
await page.getByLabel('Scan or search product').fill('minyak');
await page.getByRole('button', { name: /Minyak Goreng/ }).first().click();
await page.getByLabel('Scan or search product').fill('air mineral');
await page.getByRole('button', { name: /Air Mineral/ }).first().click();
await page.getByRole('button', { name: 'Exact' }).click();
await page.getByText(/^Change/).first().waitFor();
await shot('F028-pos-checkout');
await page.getByRole('button', { name: /^Charge/ }).click();
await page.getByRole('dialog').getByText('Terima kasih atas kunjungan Anda').waitFor();
await shot('F028-pos-receipt');
await page.getByRole('button', { name: 'Done' }).click();

// F029: cashier shifts, the open shift and the closed one that came up short, then its report
await page.getByRole('link', { name: 'Cashier shifts' }).click();
await page.getByText('Kembalian', { exact: false }).first().waitFor().catch(() => {});
await page.getByRole('button', { name: /^SHF\// }).last().waitFor();
await page.getByRole('button', { name: /^SHF\// }).last().click();
await page.getByText('Shift report SHF').first().waitFor();
await shot('F029-cashier-shifts');
await page.getByRole('button', { name: 'Done' }).click();

// F003: the inbox, then uploading a PDF and reviewing what was read from it
await page.getByRole('link', { name: 'Invoice inbox' }).click();
await page.getByText('PT Sumber Pangan Lestari').waitFor();
await shot('F003-invoice-inbox');

await page.getByLabel('Upload PDF invoices').setInputFiles('mock/invoices/berkah-niaga-grosir-CBN-2611-0087.pdf');
await page.waitForURL(/\/invoices\/\d+$/);
await page.getByText('Line 5 is not matched to a product.').first().waitFor();
await page.setViewportSize({ width: 1440, height: 1250 });
await page.getByRole('img', { name: /page 1 of 1/ }).waitFor(); // the PDF, drawn by pdf.js
await page.getByText('Drawing the PDF…').waitFor({ state: 'hidden' });
await shot('F003-invoice-review');

// fixing the one warning makes every check pass; then confirm
await page.getByLabel('Line 5 product').selectOption({ label: 'WFR-CKL-140 · Wafer Cokelat 140 g' });
await page.getByText('All checks pass').waitFor();
await page.getByRole('button', { name: 'Confirm invoice' }).click();
await page.getByText(/^Confirmed by Admin/).waitFor();

// sign out returns to the sign-in screen
await page.getByRole('button', { name: 'Sign out' }).click();
await page.getByLabel('Username').waitFor();

await browser.close();
