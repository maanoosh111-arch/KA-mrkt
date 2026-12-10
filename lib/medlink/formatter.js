function formatMoney(amount, currency) {
  const num = Number(amount || 0);
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(2);
  return `${formatted} ${currency}`.trim();
}

export function formatArabicOrderMessage(order) {
  const currency = order.currency || 'ج.م';
  const isPickup = !order.deliveryAddress || order.deliveryAddress === 'استلام من الفرع';

  const itemLines = (order.items || []).map((item) => {
    const lineTotal = Number(item.price || 0) * Number(item.quantity || 1);
    const base = `• ${item.quantity} × ${item.name} — ${formatMoney(lineTotal, currency)}`;
    const noteSuffix = item.notes && item.notes.trim() ? ` (${item.notes.trim()})` : '';
    return `${base}${noteSuffix}`;
  });

  if (Number(order.subtotal) > 0) {
    itemLines.push(`المجموع الفرعي: ${formatMoney(order.subtotal, currency)}`);
  }
  if (!isPickup && Number(order.deliveryFee) > 0) {
    itemLines.push(`رسوم التوصيل: ${formatMoney(order.deliveryFee, currency)}`);
  }

  const paymentLines = [`طريقة الدفع: ${order.paymentMethod}`];
  if (order.walletName && order.walletName.trim()) {
    paymentLines.push(`المحفظة: ${order.walletName.trim()}`);
  }
  if (order.transferReference && order.transferReference.trim()) {
    paymentLines.push(`رقم المحول منه: ${order.transferReference.trim()}`);
  }

  const sections = [
    'طلب جديد 🔔 — خالد الصالح ماركت',
    '',
    `رقم الطلب: #${order.orderId}`,
    `نوع الطلب: ${isPickup ? 'استلام من الفرع' : 'توصيل للعنوان'}`,
    '',
    '👤 بيانات العميل:',
    `الاسم: ${order.customerName}`,
    `رقم الهاتف: ${order.customerPhone}`,
    `العنوان: ${isPickup ? 'استلام من الفرع' : order.deliveryAddress}`,
    '',
    '🛒 تفاصيل الطلب:',
    ...itemLines,
    '',
    '💰 تفاصيل الدفع:',
    ...paymentLines,
    '',
    `الإجمالي النهائي: ${formatMoney(order.totalAmount, currency)}`,
  ];

  if (order.customerNotes && order.customerNotes.trim()) {
    sections.push('', '📝 ملاحظات العميل:', order.customerNotes.trim());
  }

  return sections.join('\n');
}
