const test = require('node:test');
const assert = require('node:assert/strict');

const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function orderWith(items, coupon, totals) {
  return {
    id: 9001,
    date: '2026-01-01',
    customer: 'Test Customer',
    status: 'completed',
    paymentMode: 'cash',
    items: items,
    coupon: coupon || '',
    subtotal: totals && totals.subtotal,
    discount: totals && totals.discount,
    tax: totals && totals.tax,
    total: totals && totals.total
  };
}

test('pricing applies HSN slabs to post-discount line values', () => {
  const items = [
    { id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 },
    { id: 2, name: 'Tea', hsn: '0902', price: 100, qty: 1 }
  ];

  assert.deepEqual(pricing.computeTotals(items, ''), {
    subtotal: 200,
    discount: 0,
    taxable: 200,
    tax: 23,
    cgst: 11.5,
    sgst: 11.5,
    total: 223,
    lines: [
      {
        id: 1,
        name: 'Rice',
        hsn: '1006',
        gstPercent: 5,
        gross: 100,
        discount: 0,
        taxable: 100,
        tax: 5,
        net: 105
      },
      {
        id: 2,
        name: 'Tea',
        hsn: '0902',
        gstPercent: 18,
        gross: 100,
        discount: 0,
        taxable: 100,
        tax: 18,
        net: 118
      }
    ]
  });
});

test('invoice uses the same HSN slabs as ledger pricing', () => {
  const items = [
    { id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 },
    { id: 2, name: 'Tea', hsn: '0902', price: 100, qty: 1 }
  ];

  const figures = invoice.computeInvoiceFigures(orderWith(items, ''));

  assert.deepEqual(figures, {
    subtotal: 200,
    discount: 0,
    tax: 23,
    cgst: 11.5,
    sgst: 11.5,
    total: 223,
    rows: [
      {
        name: 'Rice',
        sku: '-',
        hsn: '1006',
        qty: 1,
        price: 100,
        gstPercent: 5,
        line: 100,
        lineTax: 5
      },
      {
        name: 'Tea',
        sku: '-',
        hsn: '0902',
        qty: 1,
        price: 100,
        gstPercent: 18,
        line: 100,
        lineTax: 18
      }
    ]
  });
});

test('invoice uses the ledger coupon cap and post-discount tax base', () => {
  const items = [{ id: 1, name: 'Unslabbed item', hsn: '9999', price: 2000, qty: 1 }];
  const ledgerTotals = pricing.computeTotals(items, 'SAVE10');
  const invoiceFigures = invoice.computeInvoiceFigures(orderWith(items, 'SAVE10', ledgerTotals));

  assert.deepEqual(ledgerTotals, {
    subtotal: 2000,
    discount: 150,
    taxable: 1850,
    tax: 333,
    cgst: 166.5,
    sgst: 166.5,
    total: 2183,
    lines: [
      {
        id: 1,
        name: 'Unslabbed item',
        hsn: '9999',
        gstPercent: 18,
        gross: 2000,
        discount: 150,
        taxable: 1850,
        tax: 333,
        net: 2183
      }
    ]
  });

  assert.deepEqual(invoiceFigures, {
    subtotal: 2000,
    discount: 150,
    tax: 333,
    cgst: 166.5,
    sgst: 166.5,
    total: 2183,
    rows: [
      {
        name: 'Unslabbed item',
        sku: '-',
        hsn: '9999',
        qty: 1,
        price: 2000,
        gstPercent: 18,
        line: 2000,
        lineTax: 333
      }
    ]
  });
  assert.equal(invoiceFigures.total, ledgerTotals.total);
});

test('invoice and pricing use the same per-line GST rounding', () => {
  const items = [
    { id: 1, name: 'Tiny 1', hsn: '9999', price: 0.03, qty: 1 },
    { id: 2, name: 'Tiny 2', hsn: '9999', price: 0.03, qty: 1 }
  ];
  const ledgerTotals = pricing.computeTotals(items, '');
  const invoiceFigures = invoice.computeInvoiceFigures(orderWith(items, ''));

  assert.equal(ledgerTotals.tax, 0.02);
  assert.equal(ledgerTotals.cgst, 0.01);
  assert.equal(ledgerTotals.sgst, 0.01);
  assert.equal(ledgerTotals.total, 0.08);

  assert.equal(invoiceFigures.tax, 0.02);
  assert.equal(invoiceFigures.cgst, 0.01);
  assert.equal(invoiceFigures.sgst, 0.01);
  assert.equal(invoiceFigures.total, 0.08);
});

test('reconciliation compares invoice recomputation with stored ledger totals and skips cancelled orders', () => {
  const db = {
    orders: [
      {
        id: 1,
        date: '2026-01-01',
        customer: 'Matched',
        status: 'completed',
        items: [{ name: 'Unslabbed item', hsn: '9999', price: 100, qty: 1 }],
        coupon: '',
        subtotal: 100,
        discount: 0,
        tax: 18,
        total: 118
      },
      {
        id: 2,
        date: '2026-01-02',
        customer: 'Mismatched',
        status: 'completed',
        items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
        coupon: '',
        subtotal: 100,
        discount: 0,
        tax: 5,
        total: 105
      },
      {
        id: 3,
        date: '2026-01-03',
        customer: 'Cancelled',
        status: 'cancelled',
        items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
        coupon: '',
        subtotal: 100,
        discount: 0,
        tax: 5,
        total: 105
      }
    ]
  };

  assert.deepEqual(reports.getGstReconciliation(db), {
    totalChecked: 2,
    mismatchCount: 0,
    totalDelta: 0,
    rows: [
      {
        orderId: 1,
        date: '2026-01-01',
        customer: 'Matched',
        coupon: '',
        ledgerSubtotal: 100,
        ledgerDiscount: 0,
        ledgerTax: 18,
        ledgerTotal: 118,
        invoiceDiscount: 0,
        invoiceTax: 18,
        invoiceTotal: 118,
        delta: 0,
        matched: true
      },
      {
        orderId: 2,
        date: '2026-01-02',
        customer: 'Mismatched',
        coupon: '',
        ledgerSubtotal: 100,
        ledgerDiscount: 0,
        ledgerTax: 5,
        ledgerTotal: 105,
        invoiceDiscount: 0,
        invoiceTax: 5,
        invoiceTotal: 105,
        delta: 0,
        matched: true
      }
    ]
  });
});

test('rendered invoice displays ledger GST and total without a mismatch notice', () => {
  const items = [{ id: 1, name: 'Rice', sku: 'RICE-1', hsn: '1006', price: 100, qty: 1 }];
  const html = invoice.render(orderWith(items, '', {
    subtotal: 100,
    discount: 0,
    tax: 5,
    total: 105
  }));

  assert.ok(html.includes('CGST + SGST (Total GST)</td><td class="r">₹5.00'));
  assert.ok(html.includes('Invoice Total</td><td class="r">₹105.00'));
  assert.ok(!html.includes('Accountant Reconciliation Notice:'));
});

test('invoice figures match the ledger pricing for an HSN-mixed order', () => {
  const items = [
    { id: 8, name: 'Tea', sku: 'BEV-001', hsn: '0902', price: 140, qty: 2 },
    { id: 2, name: 'Dal', sku: 'GRN-002', hsn: '0713', price: 165, qty: 2 }
  ];
  const ledgerTotals = pricing.computeTotals(items, '');
  const invoiceFigures = invoice.computeInvoiceFigures(orderWith(items, '', ledgerTotals));

  assert.equal(invoiceFigures.tax, ledgerTotals.tax);
  assert.equal(invoiceFigures.cgst, ledgerTotals.cgst);
  assert.equal(invoiceFigures.sgst, ledgerTotals.sgst);
  assert.equal(invoiceFigures.total, ledgerTotals.total);
  assert.deepEqual(invoiceFigures.rows.map((row) => ({
    gstPercent: row.gstPercent,
    lineTax: row.lineTax
  })), ledgerTotals.lines.map((line) => ({
    gstPercent: line.gstPercent,
    lineTax: line.tax
  })));
});
