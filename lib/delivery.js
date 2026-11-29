// Who delivers an order line.
//   personal -> delivered automatically through the bot API
//   shared   -> an admin delivers it by hand from the admin panel

// A plan is "shared" when its package name says so (e.g. "Shared", "শেয়ার্ড").
function planAccess(plan) {
  const text = plan ? `${plan.package_type || plan.packageType || ''} ${plan.validity || ''}` : '';
  return /shared|শেয়ার্ড/i.test(text) ? 'shared' : 'personal';
}

// A "Shared" plan always goes to an admin, even on a product marked personal.
// Otherwise the product's own setting decides; anything unset counts as shared,
// so nothing reaches the bot unless the admin chose "personal" for it.
function lineDeliveryType(product, plan) {
  if (plan && planAccess(plan) === 'shared') return 'shared';
  return product && product.delivery_type === 'personal' ? 'personal' : 'shared';
}

module.exports = { planAccess, lineDeliveryType };
